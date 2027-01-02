# Words

Words are the sentences the assistant's own code says to you, without the model: a card's title, the buttons under it, "Approved. It goes ahead now." after you press one, the line after a restart, the answer to a chat command. Each one has a short key and a default wording, and you can reword any of them, or put all of them in another language, without changing code.

What the model is told is not here: that is the prompt files in `prompts/`. And how the model writes to you (language, length, tone) is the style settings, `docs/style.md`.

## What goes through words, and what does not

| Through words | Not through words |
|---|---|
| Card titles and texts, button labels | What the model writes: use the style settings and the prompt files |
| What you are told after you press a button | What the model is told: `prompts/*.md` |
| Notices a channel sends (Telegram, desktop, mail) | Log lines and errors meant for whoever is fixing the code |
| Answers to chat commands (`/words`, `/mode`, `/hooks`) | The command line's output |
| Lines the assistant posts by itself (a turn that failed, one that ran out of time) | The dashboard's own buttons and labels |
| | The docs |

## Seeing them

- **Dashboard:** the list of sentences shows each one's wording, its default, and where the wording comes from.
- **Chat:** `/words approve` shows the sentences with every word of the search in their key or wording, and where each comes from. `/words` alone says how many there are and how many are reworded.
- **Terminal:** `assistant words list approve`, or `words list --changed` for only the reworded ones.
- **API:** `GET /api/words` gives `{ words: [{ key, part, text, default, from?, note? }], problems: [] }`. `from` is `home` or `preset <name>`, and is missing for a sentence on its default. `?search=` narrows the list.

## Rewording one sentence

From the terminal:

```
assistant words set telegram.approved "Fine. On it."
assistant words reset telegram.approved      # back to the preset's or the default wording
```

From the dashboard, or with `PUT /api/words/telegram.approved` and `{ "text": "Fine. On it." }`; `DELETE /api/words/telegram.approved` takes it away again.

Or by hand, in `<home>/words.json`:

```json
{
  "telegram.approved": "Fine. On it.",
  "telegram.button-decline": "Not now"
}
```

A change applies from the very next sentence: the file is read again whenever it changes. Every way of writing it keeps the other lines, and none of them writes over a `words.json` that has a mistake in it (fix or remove the file first).

### Values

`{{name}}` in a sentence is a value the code fills in when it says it: `"{{count}} waiting for your answer."`. Keep the values a sentence has, in any order you like.

- A wording that **uses a value the sentence does not have** is refused, because you would see `{{when}}` as written.
- A wording that **leaves a value out** is allowed (sometimes that is what you mean), and named as a problem so it is never a slip nobody sees.

`assistant words check` lists every problem through all the layers: files that cannot be read, keys that name no sentence, and values left out or made up. The dashboard shows the same list.

## Which wording wins

`words.json` can be in the home and in any preset, and the files are merged line by line. From the winner down:

1. the presets of a mode that is on,
2. the home's own `words.json`,
3. the home's presets, the last named first,
4. the default.

So your own wording beats a preset's, and a mode can reword something while it is on.

## Making a language preset

`presets/lang-es/` is the worked example: Spanish. It has two files.

`preset.json` tells the model to write in Spanish (`docs/style.md`):

```json
{
  "description": "Spanish: ...",
  "config": { "settings": { "style": { "language": "Spanish" } } }
}
```

`words.json` has every sentence of the code in Spanish.

To make one for another language:

1. Get a file with every sentence: `assistant words export > words.json`, or start from an existing translation with `assistant words export --from lang-es`.
2. Translate the wording, never the keys, and keep every `{{value}}`.
3. Put it in `<home>/presets/lang-xx/words.json` with a `preset.json` like the one above, and add `"lang-xx"` to `"presets"` in `config.json`. Or take it straight into your own words with `assistant words import words.json`.

Sentences are added as the assistant grows. `assistant words export --missing --from lang-xx` prints only the ones your preset does not have yet, with their English wording, ready to translate; `words check` then tells you if a value got lost.

`import` takes all of a file or nothing: one line with an unknown key or a made-up value and your `words.json` stays as it was. Lines that still have the default wording are left out, so a later change to the default still reaches you.

`lang-es` was written by a model, not a native speaker. It is plain and should be understandable, but nobody fluent has checked it yet. Corrections are welcome.

## Adding sentences in a part

Register the sentences next to the code that says them, with the part's name as the first word of the key:

```ts
import { registerWords, say } from '../words.ts'

registerWords('backup', {
  done: 'Backed up {{count}} files.',
  failed: { text: 'The backup failed: {{error}}', note: '{{error}} is the reason, in English.' },
})

say(assistant.paths, 'backup.done', { count: 12 })    // or assistant.say('backup.done', { count: 12 })
```

A `note` is shown to whoever translates the line: what a value is, or where the line is shown. Keys are short and say what the line is (`backup.done`, `telegram.card-closed`). Saying a key nobody registered throws: that is a mistake in the code, and a test finds it.

An extension in the home cannot import the file by path, so the same two functions are offered by name:

```ts
export default ({ use, assistant }) => {
  const words = use('words')
  words.registerWords('myext', { hello: 'Hello from my extension.' })
  // later
  words.say(assistant.paths, 'myext.hello')
}
```

## Limits

- **No plural forms.** A sentence has one wording, whatever the number. Where English needs two (`1 duplicate`, `{{count}} duplicates`), the part registers two sentences. Other languages with more forms have to make do with the ones there are.
- **Values are filled in as the code gives them.** Some values are English words from the code (a status such as `approved`) or text from somewhere else (a tool's name, an error). A translation can only put them in a sentence, not translate them.
- **The dashboard's own interface text is not in it.** Its buttons, headings and labels stay in English.
- **The command line is not in it.** Its output is in English.
- **Sentences an extension in the home adds are only known while the assistant runs.** The terminal does not load extensions, so `words check` may name one of those as unknown; the dashboard knows them.
- The assistant cannot change any `words.json` with its own tools: a button that says "No" and means "Approve" would undo every card. Only you can.
