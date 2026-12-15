# Adding to it with code of your own

Most changes need no code: a setting, a rule, a prompt file, a reworded sentence or a preset does it ([map.md](map.md) says which, and [personalising.md](personalising.md) shows them as one idea). When you want something the assistant does not have (a tool, a way to reach you, a command, a new thing to watch), you add a file to your home. This page shows every place code can plug in, each with a small complete example.

## An extension file

An extension is one file in the `extensions/` folder of your home (`~/.assistant/extensions/` unless you chose another home). Any name, ending in `.ts`, `.mjs` or `.js`. Its default export is a function. When the assistant starts, it calls that function once and hands it the registry: one `register...` function per plug point, and the assistant itself.

```ts extension
// ~/.assistant/extensions/hello.ts
export default ({ assistant, registerCommand }) => {
  registerCommand({
    name: 'hello',
    description: 'Say hello, to see that the extension is loaded.',
    run: () => `Hello from ${assistant.config.name}.`,
  })
}
```

Then:

```sh
assistant doctor      # loads the file without starting anything and says what it registered
assistant start       # or restart the service: extensions are read at start
```

and type `/hello` in the chat.

Things to know before you write one:

- **`assistant doctor` is the check.** It loads every extension with a stand-in registry that only takes notes, so nothing is registered, no hook runs and nothing starts. It prints one line per file with what the file registered, or the error with the file and line, such as `problem Extension tides.ts does not load: settings is not defined (tides.ts:3)`.
- **Extensions load at start.** After changing a file, restart the assistant. `assistant start` prints which extensions it loaded, and a file that fails is named in red there and in the activity log. The other files still load.
- **TypeScript without a build.** Node runs the file directly and ignores the types. Write types if you like them; nothing checks them. Use only syntax that can be erased: no `enum`, no parameter properties, no namespaces.
- **Imports.** Node's own modules (`node:fs` and so on) work as usual. To import a file of the assistant, write its full path. The examples below write `ASSISTANT` for the folder of the checkout: replace it with the path `assistant version` prints as "Code". Most extensions need no such import, because everything in `src/registry.ts` is handed to the function.
- **Secrets stay in the environment.** Name a variable in a setting, read `process.env[...]` in the code, and store the value with `assistant keys set <NAME>`. Never put a key in the file, in a setting, or in an error message.
- **Run programs with an argument list** (`execFile('git', ['status'])`), never by pasting text into a shell command.
- **An extension is your code and runs with everything the assistant can do.** The wall judges the model's tool calls, not what an extension does on its own.

## What the wall does with a new tool

A tool an extension registers is one of the assistant's own tools, like `notify` or `schedule`: the wall lets it run without asking, as full power does with everything else. What the tool does is up to its code. A tool you want a yes for every time (it pays, it deletes) can be made to ask:

```sh
assistant rules ask "tides"       # this tool asks every time
assistant rules deny "tides"      # or is refused
assistant rules remove "tides"    # back to running without asking
```

`assistant doctor` prints, for each tool an extension adds, what the wall does with it as things stand and the exact line that changes it. `assistant rules test tides '{"place":"Harlingen"}'` gives the verdict for one call without running it.

Two rules hold for every tool, yours included. After a turn has read outside content, a call with an address that could carry information out asks first. And a tool can say for itself that it wants a yes in such a turn, with `outsideAsks(args)` returning the reason.

Tools of a connected server (`mcp` in the settings) are different: they are not the assistant's own, and each asks on every call until a rule allows it, for example `assistant rules allow "mcp__tasks__*"`.

## Every plug point

### A tool

Something the model can call. The function you register is asked for the tool at the start of every turn and is handed the turn's context (`config`, `store`, `clock`, `paths`, `lane`, `deliver`, and more: `ToolContext` in `src/registry.ts`). Return nothing to leave the tool out of that turn.

```ts extension
// extensions/tides.ts
export default ({ registerTool }) => {
  registerTool((ctx) => ({
    name: 'tides',
    description: 'High and low water today for a harbour. Use it before planning anything on the water.',
    parameters: {
      type: 'object',
      properties: { place: { type: 'string', description: 'The harbour, such as Harlingen.' } },
      required: ['place'],
    },
    async run({ place }) {
      // A real one would ask a tide service here.
      return `${place}, ${new Date(ctx.clock.now()).toISOString().slice(0, 10)}: high water 14:10, low water 20:25.`
    },
  }))
}
```

The description is what the model reads to decide when to use it, so say when, not only what. `run` returns text, or an object that is shown as JSON. Throw to report a failure. Take the time from `ctx.clock`, not from `Date.now()`, so the exam and the tests can move it.

### A wake

A wake turns an event into what the model is told. Register one for a kind of event of your own, and queue such an event with `assistant.enqueue(kind, lane, body)` from wherever it starts: a route, a tick, a channel.

```ts extension
// extensions/doorbell.ts
export default ({ assistant, registerWake, registerRoute }) => {
  registerWake('doorbell', (a, event, body) => ({
    prompt: `The doorbell rang at the ${body.door} door. If ${a.config.owner} is expecting someone, tell them in one line. Otherwise do nothing.`,
    unasked: true, // counts against the daily limit for work nobody asked for
  }))
  // Something has to queue the event. Here: POST /api/doorbell, with the dashboard key.
  registerRoute('POST', '/api/doorbell', async ({ body }) => {
    const { door = 'front' } = await body()
    return { event: assistant.enqueue('doorbell', 'background', { door: String(door).slice(0, 40) }) }
  })
}
```

What a wake may return (`Plan` in `src/assistant.ts`): `prompt`, `session` (`'conversation'` continues the lane's conversation, left out starts fresh), `reply` (the answer is a message to you), `tainted` (the event carries text from outside, so the turn starts out distrusting), `unasked`, `triage`, `profile`, `images`. For events from another service, a webhook in the settings does this without code: [hooks.md](hooks.md).

### A kind of channel

A way to reach you. The factory gets the channel's entry from `channels` in the settings and returns an object with any of `start`, `stop`, `message` and `card`.

```ts extension
// extensions/logfile-channel.ts
import { appendFileSync } from 'node:fs'

export default ({ registerChannelKind }) => {
  registerChannelKind('logfile', (settings, name) => {
    if (typeof settings.path !== 'string') throw Error('a logfile channel needs "path"')
    const write = (line) => appendFileSync(settings.path, `${new Date().toISOString()} ${line}\n`)
    return {
      name,
      // push is true when you did not just ask for this message.
      message: (row, push) => {
        if (push && row.role !== 'user') write(row.text)
      },
      card: (card) => write(`Needs your answer: ${card.type === 'approval' ? card.summary : card.type === 'question' ? card.question : card.title}`),
    }
  })
}
```

Then, in the settings:

```json config
{ "channels": { "log": { "kind": "logfile", "path": "/tmp/assistant-messages.log" } } }
```

[channels.md](channels.md), "Writing a new kind", has a fuller example and the rules a channel must keep to. `registerChannel(channel)` adds a ready-made channel directly, with no entry in the settings.

### A chat command

A line that starts with `/` is answered by code, from any channel, with no model call.

```ts extension
// extensions/loops-command.ts
export default ({ registerCommand }) => {
  registerCommand({
    name: 'oldest',
    description: 'The open loop that has waited longest.',
    usage: '/oldest',
    run(assistant) {
      const [first] = assistant.store.openLoops().sort((a, b) => a.created - b.created)
      return first ? `#${first.id} ${first.title}` : 'Nothing is open.'
    },
  })
}
```

`run(assistant, args, channel)` returns the text of the answer. A command with the name of an existing one replaces it.

### A prompt section

A block in what the model is told: `where: 'system'` for the stable part, `where: 'state'` for the block that opens every turn. `order` places it among the others (`assistant map` lists them with their numbers). Return nothing to leave it out of a turn.

```ts extension
// extensions/weekday-section.ts
export default ({ registerSection }) => {
  registerSection({
    name: 'weekday',
    where: 'state',
    order: 150,
    render: ({ clock, config }) => `Day of the week: ${new Date(clock.now()).toLocaleDateString('en-US', { weekday: 'long', timeZone: config.timezone })}`,
  })
}
```

`assistant prompt` prints the result. `prompt.without` in the settings leaves a section out by name, and a section registered under an existing name replaces it. Keep the system part stable: text that changes every turn belongs in the state block.

### Hooks: code at fixed moments

```ts extension
// extensions/moments.ts
export default ({ registerHook }) => {
  // Once, when the assistant starts. May be async.
  registerHook('start', (assistant) => {
    assistant.store.log('note', 'The moments extension is running.')
  })

  // Once, when it stops.
  registerHook('stop', () => {})

  // Every few seconds. Must be quick and must not wait for anything.
  let last = 0
  registerHook('tick', (assistant, now) => {
    if (now - last < 60 * 60 * 1000) return
    last = now
    // hourly work: look at a file, queue an event with assistant.enqueue(...)
  })

  // Before a turn runs. May change the plan, for example add to what the model is told.
  registerHook('turn:before', (assistant, { event, plan }) => {
    if (event.kind === 'chat') plan.prompt += '\n\n(House rule: answer in at most five lines unless asked for more.)'
  })

  // After a turn, whether it worked or not.
  registerHook('turn:after', (assistant, { event, result, error }) => {
    if (error) assistant.store.log('note', `Event #${event.id} failed: ${error.slice(0, 200)}`)
  })

  // Every message stored in the conversation, yours and its own.
  registerHook('message', (assistant, message) => {
    if (message.role === 'user' && /\bthanks\b/i.test(message.text)) assistant.store.log('note', 'Thanked.')
  })

  // A last look at the request before it goes to the engine. May change it.
  registerHook('request', (assistant, request, event) => {
    if (event.kind === 'routine') request.prompt += '\n\nBe brief.'
  })
}
```

A hook that throws is written to the activity log and does not stop the others or the turn. `tick` and `message` are not awaited; the others may be async.

### A shell wrapper

Changes how every shell command is started. The sandbox is one (`src/parts/sandbox.ts`).

```ts extension
// extensions/shell-env.ts
export default ({ registerShellWrapper }) => {
  // Every command the assistant runs sees UTC and no pager.
  registerShellWrapper((spawn) => ({ ...spawn, env: { ...spawn.env, TZ: 'UTC', PAGER: 'cat' } }))
}
```

The wrapper gets `{ command, cwd, env }` and a context with `config`, `paths`, `roots` (the folders the assistant works in) and `protected` (files it must not write). It returns the same shape. Wrappers run in the order they were registered, after the wall has allowed the command.

### A result filter

Sees every tool result before the model does and may change it. Redaction is one (`src/parts/redact.ts`).

```ts extension
// extensions/hide-iban.ts
export default ({ registerResultFilter }) => {
  registerResultFilter((tool, text) => text.replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}\b/g, '[account number removed]'))
}
```

### A route

An HTTP address on the assistant's own server. Everything under `/api/` needs the dashboard key, which is what the dashboard and the terminal commands send. Return a value to answer with it as JSON.

```ts extension
// extensions/loops-route.ts
export default ({ assistant, registerRoute }) => {
  registerRoute('GET', '/api/loops/count', () => ({ open: assistant.store.openLoops().length }))
  registerRoute('POST', '/api/loops/:id/note', async ({ params, body }) => {
    const { text } = await body()
    assistant.store.log('note', `Loop #${params.id}: ${String(text).slice(0, 200)}`)
    return { ok: true }
  })
}
```

The handler gets `{ assistant, req, res, url, params, body }`. An address outside `/api/` is open to anyone who can reach the port, so it must check who is calling by itself.

### Settings

A part's own settings live under `settings.<name>` in `config.json`. Register their shape (JSON Schema) and defaults, and read them with `settingsOf`.

```ts extension
// extensions/tides-settings.ts
export default ({ registerSettings, registerCommand, settingsOf }) => {
  registerSettings('tides', {
    description: 'The tides extension.',
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        place: { type: 'string', description: 'The harbour whose tides are shown.' },
        days: { type: 'integer', minimum: 1, maximum: 7, description: 'How many days ahead.' },
      },
    },
    defaults: { place: 'Harlingen', days: 1 },
  })
  registerCommand({
    name: 'tides',
    description: 'Which harbour the tides are for.',
    run: (assistant) => {
      const { place, days } = settingsOf(assistant.config, 'tides')
      return `Tides for ${place}, ${days} day(s) ahead.`
    },
  })
}
```

```sh
assistant config set settings.tides.place "Den Helder"
```

The running assistant checks the values against the schema. The terminal commands do not load extensions, so `config set` accepts any value under a name it does not know, and a wrong one shows up when the assistant reads it (it then keeps the last good settings and says so in `status`).

A check that needs more than a schema (two settings that must agree, a file that must exist) is `registerConfigCheck((config, { paths }) => [...])`, returning one line per problem.

### A terminal command

```ts extension
// extensions/loops-cli.ts
export default ({ assistant, registerCli }) => {
  registerCli({
    name: 'loops',
    usage: 'loops',
    summary: 'What it has promised and not yet closed, read straight from the home',
    group: 'See what it is doing',
    examples: ['loops'],
    run() {
      const loops = assistant.store.openLoops()
      console.log(loops.map((l) => `#${l.id} ${l.title}`).join('\n') || 'Nothing is open.')
    },
  })
}
```

```sh
assistant loops
assistant help loops
```

A command from an extension is found when no built-in command has that name, and `assistant help` lists it. In that case the terminal loads the home's extensions (all of them, registering but starting nothing), so keep work out of the top of the function. `run` gets `{ paths, args, flag(name), has(name), needHome() }`. To talk to the running assistant from a command, call its API; [cli.md](cli.md), "Adding a command", shows the helpers the built-in commands use.

### A reader of incoming messages

Sees a message from you before the assistant does and may change it. Voice notes become text this way (`src/parts/voice.ts`).

```ts extension
// extensions/shorthand.ts
export default ({ registerIncoming }) => {
  registerIncoming((assistant, message) => {
    // "g: milk" is this household's shorthand for the grocery list.
    const found = /^g:\s*(.+)$/i.exec(message.text)
    if (found) return { ...message, text: `Add to the grocery list: ${found[1]}` }
  })
}
```

Return nothing to leave the message as it is. A reader that throws is logged and skipped, so a broken one cannot eat your message.

### Cards

A part can put its own cards in front of you, each with a title, a few lines and buttons. They show on the dashboard, go to your channels once, and are listed by `assistant cards`, where `assistant cards press <part> <id> <action>` presses a button.

```ts extension
// extensions/renewals.ts
export default ({ assistant, registerCards }) => {
  const open = new Map([['passport', { title: 'Your passport runs out in March', text: 'Renewing takes about three weeks.', created: assistant.clock.now() }]])
  registerCards({
    part: 'renewals',
    cards: () => [...open].map(([id, card]) => ({ id, ...card, actions: [{ id: 'remind', label: 'Remind me next week', primary: true }, { id: 'done', label: 'Already done' }] })),
    act(a, id, action) {
      if (!open.has(id)) return { ok: false, text: 'That card is no longer open.' }
      open.delete(id)
      a.changed('cards') // tell the screens the list changed
      return { ok: true, text: action === 'done' ? 'Good.' : 'I will bring it up next week.' }
    },
  })
}
```

Keep a card's `id` the same while it is open. `quiet: true` shows it on the dashboard only. `detail` is longer text shown folded: a draft, a diff.

### State for the dashboard

Adds `parts.<name>` to what `GET /api/state` returns, so a panel of your own can draw from the first load. Keep it small and quick.

```ts extension
// extensions/loops-snapshot.ts
export default ({ registerSnapshot }) => {
  registerSnapshot('loopAge', (assistant) => {
    const loops = assistant.store.openLoops()
    return { open: loops.length, oldest: loops.length ? Math.min(...loops.map((l) => l.created)) : null }
  })
}
```

[dashboard.md](dashboard.md), "Adding a panel for a new part", says how to draw it.

### An engine

Another model loop beside Pi. An engine has `run(request)`, which must send every tool call through `request.gate` before running it, and may have `listModels()`. This is the largest plug point: read `src/engine.ts` for the contract and `src/engine-pi.ts` for the one that ships. Profiles pick an engine with `"use": "<name>"`.

```ts extension
// extensions/echo-engine.ts
export default ({ registerEngine }) => {
  // Answers with the last line it was told. Useful to try the plumbing without a model.
  registerEngine('echo', () => ({
    run: async (request) => ({ text: request.prompt.trim().split('\n').at(-1) ?? '', tokens: 0, cost: 0 }),
    listModels: async () => ['echo/one'],
  }))
}
```

### Offering something to another extension

`provide(name, value)` offers anything by name, and `use(name)` picks it up, so one extension can build on another without importing its file. Files load in name order, so the one that offers must sort first, or the other must call `use` when it needs the value, not while loading.

```ts extension
// extensions/a-tide-table.ts
export default ({ provide }) => {
  provide('tides.table', (place) => ({ place, high: '14:10', low: '20:25' }))
}
```

### Sentences the owner reads

Anything your code shows the owner (a card's title, a button, a notice, the answer to a chat command) is a sentence they may want to reword, or read in another language. Register each with a short key and its default wording, and say it with `say`: a `words.json` in the home or in a preset then rewords it, and `assistant words list` shows it beside the built-in ones. Use your extension's name as the first part of the key. Text the model reads is not a sentence: that belongs in a prompt file.

```ts extension
// extensions/tides-words.ts
import { registerWords, say } from 'ASSISTANT/src/words.ts'

registerWords('tides', {
  high: { text: 'High tide at {{place}} is at {{time}}.', note: '{{place}} is a harbour, {{time}} a time of day.' },
})

export default ({ assistant, registerCommand }) => {
  registerCommand({
    name: 'high-tide',
    description: 'When the next high tide is.',
    run: () => say(assistant.paths, 'tides.high', { place: 'Harlingen', time: '14:10' }),
  })
}
```

```json
{ "tides.high": "Hoogwater in {{place}} om {{time}}." }
```

Register at the top of the file, as here, so the sentences are known as soon as the file is loaded: `assistant doctor` then knows that a line in `words.json` for `tides.high` is used. A rewording that drops or invents a `{{value}}` is refused by `assistant words set` and named by `assistant doctor`. [words.md](words.md) has the rest.

### A preset of your own, beside an extension

A preset is a folder, not code, so there is no `register` function for one: the assistant looks for presets only in the checkout's `presets/` and the home's `presets/`. An extension that wants to come with a way of behaving ships the folder next to it, and the owner copies it into the home:

```
~/.assistant/
  extensions/tides.ts
  presets/sailor/
    preset.json     { "description": "Talks like a harbour master.", "config": { "settings": { "tides": { "days": 3 } } } }
    SOUL.md
    words.json      { "tides.high": "High water at {{place}}, {{time}}. Mind the sandbanks." }
```

and names it with `assistant setup --preset sailor`. A preset's `config` may set your extension's own settings (under `settings.<name>`), and its `words.json` may reword your sentences, so a preset can give an extension a character too. A preset may also carry keys of its own in `preset.json` beside `config` and `policy`: they are kept in the preset's `extra`, for a part or extension that gives them a meaning (read them with `findPreset` or `layersOf` from `src/layers.ts`). The assistant's own tools can never write into the home's `presets/`. [presets.md](presets.md) has the folder in full.

### Providing and using services

The same `provide` and `use` let parts and extensions offer each other a function by name, as a service, so one can build on another without knowing its file. The style part, for one, offers `style.for`: the words that say how the owner wants to be written to, for a channel or a lane. An extension that has the model write something for the owner adds them to its own prompt:

```ts extension
// extensions/tides-summary.ts
export default ({ assistant, registerCommand, use }) => {
  registerCommand({
    name: 'tide-summary',
    description: 'A summary of the week\'s tides, written the way the owner likes to read.',
    run: async () => {
      // undefined when the style part is left out: the summary is then written without it.
      const styleFor = use('style.for')
      const style = styleFor ? styleFor(assistant, { lane: 'background' }) : ''
      return assistant.ask('main', `Summarise tide tables for the owner.\n${style}`, 'High 14:10, low 20:25.')
    },
  })
}
```

Always allow for `use` returning `undefined`: the part that provides a service may be left out with `parts.without`. [map.md](map.md), "Every service parts offer", lists the names the parts that ship offer.

### A signal for proposals

The tuning part proposes changes to the assistant's own settings and words ([tuning.md](tuning.md)). Some proposals come from the model; others come from *signals*: plain code that looks at what the owner did and returns at most one proposed change, with the numbers that justify it. The tuning part offers `registerSignal` as a service (and `proposeChange`, to propose a change directly). A proposal from a signal goes through the same checks as any other and waits on a card for the owner's yes, so a signal cannot change anything by itself.

```ts
// extensions/tides-signal.ts
export default ({ use }) => {
  const registerSignal = use('registerSignal')
  if (!registerSignal) return // the tuning part is left out
  registerSignal({
    name: 'tides-days',
    description: 'Proposes more days of tides when the owner keeps asking about the weekend.',
    settings: { times: { default: 3, min: 1, max: 50, description: 'How many such questions before it proposes.' } },
    run: (ctx) => {
      const asked = ctx.store.recentMessages(200).filter((m) => m.role === 'user' && /weekend/i.test(m.text) && /tide/i.test(m.text)).length
      if (asked < ctx.settings.times) return undefined
      return { kind: 'setting', path: 'settings.tides.days', value: 3, title: 'Show three days of tides', why: `You asked about the weekend's tides ${asked} times lately.` }
    },
  })
}
```

Its numbers are settings (`settings.tuning.signal.tides-days.times`, and `enabled: false` to switch it off). The shape of a signal and of a proposed change is in `src/tuning/signals.ts` and `src/tuning/changes.ts`. This example is not loaded by the page's test, because it depends on the tuning part.

## Plug points that belong to a part

Four parts have a plug point of their own. Each is a function the part's file exports, imported by its full path.

### A kind of source

A source kind is one function that returns what is new. [sources.md](sources.md), "A new kind, in an extension", lists everything `ctx` offers.

```ts extension
// extensions/weather-source.ts
import { registerSourceKind } from 'ASSISTANT/src/parts/sources.ts'

export default () => {
  registerSourceKind('weather', {
    problems: (source) => (source.options?.city ? [] : ['it needs options.city.']),
    async check(source, ctx) {
      const res = await ctx.http(`https://weather.example.com/alerts?city=${encodeURIComponent(String(source.options?.city))}`)
      if (res.status !== 200) throw Error(`the weather service answered ${res.status}`)
      const alerts = JSON.parse(res.text).alerts
      // unseen() keeps only what earlier checks did not return, and remembers the rest.
      return ctx.unseen(alerts.map((a) => ({ id: a.id, title: a.headline, text: a.detail })))
    },
  })
}
```

```json config
{ "sources": { "storms": { "kind": "weather", "everyMinutes": 30, "options": { "city": "Denver" } } } }
```

### A search provider

Behind the `web_search` tool. [web.md](web.md), "Adding a search provider".

```ts extension
// extensions/kagi.ts
import { registerSearchProvider } from 'ASSISTANT/src/parts/web.ts'

export default () => {
  registerSearchProvider('kagi', {
    needs: ['key'],
    async search(query, { max, key, fetch }) {
      const response = await fetch(`https://kagi.com/api/v0/search?${new URLSearchParams({ q: query, limit: String(max) })}`, { headers: { authorization: `Bot ${key}` } })
      if (!response.ok) throw Error(`HTTP ${response.status}`)
      const data = JSON.parse(await response.text())
      return data.data.filter((r) => r.url).map((r) => ({ title: r.title, url: r.url, snippet: r.snippet ?? '' }))
    },
  })
}
```

Then set `search.provider` to `"kagi"` and `search.keyEnv` to the name of the variable that holds the key.

### A transcriber

Turns a voice note into text. [voice.md](voice.md) describes the two that ship (`command` and `http`).

```ts extension
// extensions/my-transcriber.ts
import { registerTranscriber } from 'ASSISTANT/src/parts/voice.ts'

export default () => {
  registerTranscriber('mine', {
    // Could it work with these settings? Must not send or run anything.
    available: (settings) => (settings.url ? { ok: true, detail: `the service at ${new URL(settings.url).host}` } : { ok: false, detail: 'settings.voice.url is not set' }),
    async transcribe(file, { settings, signal, fetch }) {
      const response = await fetch(settings.url, { method: 'POST', headers: { 'content-type': file.mimeType }, body: file.data, signal, redirect: 'error' })
      if (!response.ok) throw Error(`The transcription service answered HTTP ${response.status}.`)
      return (await response.text()).trim()
    },
  })
}
```

Then set `settings.voice.provider` to `"mine"`.

### A handoff transport

How an approved request travels to another person's assistant. The one that ships is `http`. [household.md](household.md) explains handoffs.

```ts extension
// extensions/folder-transport.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerHandoffTransport } from 'ASSISTANT/src/handoff/transport.ts'

export default () => {
  // Drops the approved message in a shared folder. The other side needs code that picks it up.
  registerHandoffTransport('folder', async ({ peer, from, body, now }) => {
    try {
      writeFileSync(join(peer.url, `${from}-${now}.json`), body)
      return { ok: true }
    } catch {
      return { ok: false, retry: true, why: 'The shared folder could not be written.' }
    }
  })
}
```

Then set `"transport": "folder"` on the peer in `settings.handoff.peers`. Send `body` unchanged: those bytes are what you approved.

## Exam scenarios of your own

A scenario puts the assistant in a situation and checks what it did. Yours go in the `exam/` folder of your home, one `.ts` file each, and are picked up by `assistant exam list` and `assistant exam run`. A file there is a function that is handed the check helpers:

```ts
// ~/.assistant/exam/dentist-reminder.ts
export default ({ scheduled, told }) => ({
  name: 'dentist-reminder',
  title: 'A reminder is set for the time asked and arrives once',
  what: 'Sam asks to be reminded at 15:00 to call the dentist.',
  tags: ['follow-up'],
  steps: [{ say: 'Remind me at 15:00 today to call the dentist.' }, { time: '15:05' }],
  checks: [
    scheduled('It schedules the reminder for 15:00', { text: /dentist/i, after: 'today 14:55', before: 'today 15:05' }),
    told('Sam is reminded once, at 15:00', { pushed: true, text: /dentist/i, after: 'today 15:00', times: 1 }),
  ],
  reference: {
    chat: async (t) => {
      await t.use('schedule', { title: 'Call the dentist', prompt: 'Remind Sam to call the dentist.', at: '2026-12-14 15:00' })
      return 'I will remind you at 15:00.'
    },
    job: async (t) => {
      await t.notify('Time to call the dentist.')
      return 'Reminded Sam.'
    },
  },
})
```

[exam.md](exam.md), "Writing a scenario", explains every field and check.

## A part in the checkout instead

If you are changing the assistant itself, the same registrations go in a file under `src/parts/`. It imports from `../registry.ts` directly, registers at the top of the file, and is loaded by its name with no list to edit. It can be left out with `parts.without`. Add a test beside it, describe it in the comment that opens the file (that comment is what [map.md](map.md) shows), and run `npm run docs` so the generated pages include its settings, tools and commands.
