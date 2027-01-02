# Style

Style is how the assistant writes to you: which language, how long, in what tone, with or without Markdown and emoji, and how much it explains. You choose it in the settings, the same way for everything, and you can choose differently for one channel (short plain text on your phone) or one lane (terse background reports).

The settings only pick which words the model is told. The words themselves are in `prompts/style.md`, so what "brief" or "warm" means is yours to change without touching code.

With every setting on its default, nothing is added to what the model is told: the assistant writes as it did before style existed.

## In short

```json
{
  "settings": {
    "style": {
      "language": "",
      "length": "brief",
      "tone": "warm",
      "format": "markdown",
      "emoji": "never",
      "explain": "little",
      "extra": "Call me Sam, never Samuel.",
      "channels": {
        "telegram": { "format": "plain", "length": "brief" }
      },
      "lanes": {
        "background": { "tone": "dry", "extra": "Reports are read on a lock screen: lead with the one line that matters." }
      }
    }
  }
}
```

Put it in `config.json` (or a preset's `preset.json` under `"config"`). The settings check refuses a wrong value with a line that says where it is, such as `settings.style.length: ...`.

## The settings

| Setting | Values | Default | What it does |
|---|---|---|---|
| `language` | any text | `""` | The language it writes to you in, such as `"Spanish"`. Empty: the language you write in. Names, code, commands and quotes stay as they are. |
| `length` | `brief`, `normal`, `thorough` | `normal` | `brief`: one to three sentences, or a short list. `thorough`: the answer, then the reasoning, what it checked and what it set aside. |
| `tone` | `plain`, `warm`, `dry`, `playful`, `formal` | `plain` | How it sounds. |
| `format` | `plain`, `markdown`, `spoken` | `markdown` | `plain`: no Markdown at all, for a channel that shows it as raw symbols. `spoken`: words meant to be heard, for voice chat: short sentences, no lists, links or code. |
| `emoji` | `never`, `sometimes`, `often` | `sometimes` | |
| `explain` | `little`, `normal`, `teach` | `normal` | `little`: the result, for someone who knows the subject. `teach`: why as well as what, terms explained, steps shown. |
| `extra` | any text | `""` | Anything else, in your own words. Added to what the model is told as it is. |
| `channels.<name>` | any of the above | none | A different style where you read it. |
| `lanes.<name>` | any of the above | none | A different style for one lane. |

A setting on its default adds no words. So `"length": "normal"` and leaving `length` out are the same.

What you say in a message ("give me the long version") wins over all of these, for that answer: the model is told so.

## Channels and lanes

`channels` and `lanes` hold only what differs. Everything they leave out comes from the general style.

- **A channel** is named the way messages record it: `dashboard`, `terminal`, `api`, or the name of a channel in `"channels"` (such as `phone`). The kind of a channel works too: `"telegram"` covers every Telegram channel. A channel's own name wins over its kind.
- **`voice`** is the dashboard's voice chat. It comes with a style of its own: `length` `brief`, `format` `spoken`, `emoji` `never`, and its opening is the block `## channel: voice`. What you set under `channels.voice` lies over that, one setting at a time. [phone-and-voice.md](phone-and-voice.md) has the rest.
- **A lane** is one of `config.lanes`: `chat`, `background`, `worker`, or one of yours. A lane that does not exist is refused by the settings check, because its style would never apply.

When a lane and a channel both set the same thing, **the channel wins**. Where the words are read says more about how they should look than which queue the work ran in. The lane's other settings still apply.

Where each one goes:

- The general style, with the lane's over it, is in the system prompt of that lane. It changes only when you change the settings.
- The channel's style is in the state block at the start of a turn, because one conversation can be answered on the dashboard now and on your phone a minute later. It names the channel and repeats only the settings the channel changes.
- Which channel a turn answers on comes from what woke it: your message carries the channel it came in on, and a yes or an answer you gave on a card carries the channel you pressed it on. A turn nobody waits on (a routine, a background task) has no channel and gets the general style with its lane's.

## Changing what a choice means

`prompts/style.md` holds one block per choice:

```markdown
## length: brief
- Keep it brief. Give the answer in one to three sentences, ...

## tone: warm
- Warm tone: write like someone who knows {{owner}} and is glad to help. ...
```

To change what "brief" means for you, copy the file to `<home>/prompts/style.md` and edit the block. Your copy need not hold every block: a block you leave out keeps the built-in words, and a block you leave empty says nothing. Text before the first `##` is a note for you, never shown to the model.

The other blocks:

- `intro`: the heading and the lines that say how the style relates to everything else. Shown once, before the lines of the settings that are off their default.
- `channel`: the line that opens the channel's part in the state block. `{{channel}}` is the channel's name.
- `language`: used when `language` is set, with `{{language}}` filled in. `language: owner` is the block for an empty `language`, and is only said by a channel that sets it back.

`{{owner}}`, `{{name}}` and the other values every prompt has can be used in any block.

A preset can bring its own `prompts/style.md` the same way, and the layers decide which one is in force (`docs/presets.md`).

## For other parts

A part that has the model write something you will read (a summary, a notice) can ask for the style in force:

```ts
import { use } from '../registry.ts'
const styleFor = use<(assistant: Assistant, where: { channel?: string; lane?: string }) => string>('style.for')
const lines = styleFor?.(assistant, { channel: 'telegram', lane: 'background' }) ?? ''
```

It returns the lines for every setting that is off its default, then the free text, or an empty string when there is nothing to say.

## Adding a setting

In `src/parts/style.ts`: add the name and its values to `CHOICES`, its default to `STYLE_DEFAULTS` and a line to `DESCRIPTIONS`, and add the override field to `override()`. Then add one `## name: value` block per value to `prompts/style.md`, with an empty block or a neutral line for the default.

## Limits

- The style is advice to the model, not a filter on what it writes. A model can still slip, especially on `length` and `emoji`.
- Sentences the assistant's own code says (card titles, buttons, notices) are not written by the model, so style does not reach them. To change those, or to put them in another language, see `docs/words.md`.
- The channel is known only for a turn that answers a message or a press. A notification from a routine is written before anyone knows where you will read it, so it gets the general style and its lane's.
- `language` changes what the model writes. The dashboard's own buttons and labels stay in English.
