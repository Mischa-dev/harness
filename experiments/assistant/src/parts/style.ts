// Style: how the model is told to write to the owner, as settings (config.settings.style).
// docs/style.md is the owner's guide.
//
// The settings pick blocks of words out of prompts/style.md: "length": "brief" adds the block
// "## length: brief", and so on. So the code decides which block, and a person decides what
// the block says by editing the prompt file (the home's copy, or a preset's). A setting left
// on its default adds nothing: with every setting on its default the model is told exactly
// what it was told before this part existed.
//
// Three levels, each over the one before:
//   the general style       settings.style.length, .tone, ...
//   the lane's              settings.style.lanes.<lane>.*       (a terse style for background reports)
//   the channel's           settings.style.channels.<channel>.* (short plain text on a phone)
// When a lane and a channel both set the same thing, the channel wins: where the words are
// read says more about how they should look than which queue the work ran in.
//
// The general and the lane's style go in the system prompt, which stays the same from turn to
// turn. The channel's goes in the state block that opens each turn, because one conversation
// is answered now on the dashboard and now on a phone. Which channel a turn answers on is read
// from its event: a message carries the channel it came in on, and a yes or an answer given on
// a card carries the channel it was given on. A turn nobody is waiting on (a routine, a
// worker's task) has no channel, and gets the general and the lane's style only.
//
// Another part that has the model write for the owner (a notice, a summary) asks for the
// style in force with use('style.for')(assistant, { channel?, lane? }) and adds it to its own prompt.
//
// To add a setting: add it to CHOICES (or beside `language`), give it a default, and add its
// blocks to prompts/style.md. To change what a choice means: edit prompts/style.md.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import type { Config } from '../config.ts'
import { builtinPrompts, fill, readPrompt, type Paths } from '../home.ts'
import { promptValues } from '../prompt.ts'
import { provide, registerConfigCheck, registerSection, registerSettings, settingsOf, type SectionContext } from '../registry.ts'
import type { EventRow } from '../store.ts'

/** The settings that are one of a few fixed words, in the order their lines are shown. */
export const CHOICES = {
  length: ['brief', 'normal', 'thorough'],
  tone: ['plain', 'warm', 'dry', 'playful', 'formal'],
  format: ['plain', 'markdown', 'spoken'],
  emoji: ['never', 'sometimes', 'often'],
  explain: ['little', 'normal', 'teach'],
} as const
type Choice = keyof typeof CHOICES

export type Style = { language: string; extra: string } & { [K in Choice]: (typeof CHOICES)[K][number] }
export type StyleSettings = Style & { channels: Record<string, Partial<Style>>; lanes: Record<string, Partial<Style>> }

/** What the assistant does when nothing is said: each of these adds no words to the prompt. */
export const STYLE_DEFAULTS: Style = { language: '', length: 'normal', tone: 'plain', format: 'markdown', emoji: 'sometimes', explain: 'normal', extra: '' }

/** Every setting but `extra`, which is free text and adds up instead of replacing. */
const KEYS = ['language', ...(Object.keys(CHOICES) as Choice[])] as const
type Key = (typeof KEYS)[number]

const DESCRIPTIONS: Record<keyof Style, string> = {
  language: 'The language it writes to you in, such as "Spanish" or "Dutch". Empty: the language you write in.',
  length: 'How long its answers are. brief: a few sentences. normal: as long as the answer needs. thorough: the answer, then the reasoning, what it checked and what it set aside.',
  tone: 'How it sounds. plain: direct. warm: kind where that is true. dry: spare and matter of fact. playful: light, with a joke now and then. formal: as to a client.',
  format: 'markdown: lists, tables and code blocks where they help (the dashboard and Telegram both show them). plain: plain text only. spoken: words meant to be heard, read aloud by voice chat: short sentences, no lists, links or code.',
  emoji: 'never, sometimes (now and then, where one carries meaning) or often.',
  explain: 'How much it explains. little: the result, for someone who knows the subject. normal: as much as the question calls for. teach: why as well as what, with terms explained and the steps shown.',
  extra: 'Anything else about how it should write, in your own words. Added to what it is told as it is.',
}

const choice = (key: Choice, extra: Record<string, unknown> = {}) => Type.Union(CHOICES[key].map((value) => Type.Literal(value)), { description: DESCRIPTIONS[key], ...extra })
const override = (what: string) =>
  Type.Record(
    Type.String(),
    Type.Object(
      {
        language: Type.Optional(Type.String({ description: DESCRIPTIONS.language })),
        length: Type.Optional(choice('length')),
        tone: Type.Optional(choice('tone')),
        format: Type.Optional(choice('format')),
        emoji: Type.Optional(choice('emoji')),
        explain: Type.Optional(choice('explain')),
        extra: Type.Optional(Type.String({ description: 'More words for this one. Added after the general "extra", not instead of it.' })),
      },
      { additionalProperties: false },
    ),
    { description: what },
  )

registerSettings('style', {
  description: 'How the assistant writes to you: language, length, tone, formatting. The words behind each choice are in prompts/style.md. A setting on its default adds nothing to what the model is told.',
  schema: Type.Object(
    {
      language: Type.String({ description: DESCRIPTIONS.language }),
      length: choice('length'),
      tone: choice('tone'),
      format: choice('format'),
      emoji: choice('emoji'),
      explain: choice('explain'),
      extra: Type.String({ description: DESCRIPTIONS.extra }),
      channels: override(
        'A different style where you read it, by channel: the name of a channel in "channels", the kind of one ("telegram" covers every Telegram channel), or "dashboard", "terminal", "api". Only what is named here differs from the general style. Wins over a lane\'s style.',
      ),
      lanes: override('A different style for one lane, such as a terse one for "background", whose messages reach you as notifications. Only what is named here differs from the general style.'),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { ...STYLE_DEFAULTS, channels: {}, lanes: {} },
})

export const styleSettings = (config: Config) => settingsOf<StyleSettings>(config, 'style')

// An override for a lane that does not exist would never apply, and nothing would say so.
// A channel is not checked the same way: a preset may name "telegram" for homes that have
// one, and must still load in a home that has none.
registerConfigCheck((config) => {
  const lanes = Object.keys(config.lanes)
  return Object.keys(styleSettings(config).lanes ?? {})
    .filter((name) => !lanes.includes(name))
    .map((name) => `settings.style.lanes.${name}: there is no lane called "${name}". The lanes are: ${lanes.join(', ')}`)
})

// --- the words --------------------------------------------------------------------------------------

/** The "## name" blocks of a style.md, by name. Text before the first heading is a note for the person editing and is dropped. */
function blocksOf(text: string): Map<string, string> {
  const pieces = text.split(/^## +(.+?)[ \t]*$/m) // ['note', 'intro', text, 'length: brief', text, ...]
  const out = new Map<string, string>()
  for (let i = 1; i < pieces.length; i += 2) out.set(pieces[i]!.toLowerCase(), (pieces[i + 1] ?? '').trim())
  return out
}

type Words = { block(name: string, more?: Record<string, string>): string }

/**
 * The words in force for a home. Its own style.md (or a preset's) need not repeat every
 * block: one it leaves out keeps the built-in words, one it leaves empty says nothing.
 */
function wordsFor(config: Config, paths: Paths): Words {
  const own = blocksOf(readPrompt(paths, 'style.md'))
  let builtin: Map<string, string> | undefined
  const values = promptValues(config, paths)
  return {
    block(name, more = {}) {
      const text = own.get(name) ?? (builtin ??= blocksOf(readFileSync(join(builtinPrompts, 'style.md'), 'utf8'))).get(name) ?? ''
      return fill(text, { ...values, ...more })
    },
  }
}

/** The lines for the named settings of a style, in the fixed order. */
function lines(words: Words, style: Style, keys: readonly Key[]): string[] {
  return KEYS.filter((key) => keys.includes(key))
    .map((key) => (key === 'language' ? (style.language.trim() ? words.block('language', { language: style.language.trim() }) : words.block('language: owner')) : words.block(`${key}: ${style[key]}`)))
    .filter(Boolean)
}

// --- which style applies ----------------------------------------------------------------------------

const general = (settings: StyleSettings): Style => Object.fromEntries((Object.keys(STYLE_DEFAULTS) as (keyof Style)[]).map((key) => [key, settings[key] ?? STYLE_DEFAULTS[key]])) as Style

/**
 * Styles a part gives a channel of its own, such as short spoken answers for "voice" (the
 * dashboard's voice chat, src/parts/pocket.ts). The owner's settings for that channel lie over
 * them, one setting at a time. A part registers one with use('style.channel')(name, style).
 */
const partChannels = new Map<string, Partial<Style>>()
export function registerChannelStyle(channel: string, style: Partial<Style>) {
  partChannels.set(channel, style)
}
provide('style.channel', registerChannelStyle)

/** What a channel overrides: by its own name first, then by its kind, so "telegram" covers a Telegram channel called "phone". */
function channelOverride(config: Config, settings: StyleSettings, channel: string | undefined): Partial<Style> | undefined {
  if (!channel) return undefined
  const kind = (config.channels as Record<string, { kind?: unknown } | undefined>)[channel]?.kind
  const own = settings.channels?.[channel] ?? (typeof kind === 'string' ? settings.channels?.[kind] : undefined)
  const part = partChannels.get(channel)
  return part ? { ...part, ...own } : own
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

type InForce = {
  /** The general style with the lane's over it: what the system prompt says. */
  base: Style
  /** That, with the channel's over it. */
  full: Style
  /** The settings the channel changes from the base. */
  changed: Key[]
  /** The free text of each level that has some: the general, the lane's, the channel's. */
  extras: string[]
  channelExtra: string
}

function inForce(config: Config, where: { lane?: string; channel?: string }): InForce {
  const settings = styleSettings(config)
  const lane = where.lane ? settings.lanes?.[where.lane] : undefined
  const channel = channelOverride(config, settings, where.channel)
  const base = { ...general(settings), ...lane }
  const full = { ...base, ...channel }
  return {
    base,
    full,
    changed: KEYS.filter((key) => channel?.[key] !== undefined && channel[key] !== base[key]),
    extras: [text(settings.extra), text(lane?.extra)].filter(Boolean),
    channelExtra: text(channel?.extra),
  }
}

const offDefault = (style: Style) => KEYS.filter((key) => style[key] !== STYLE_DEFAULTS[key])

/** The channel a turn answers on: where the owner's message came in, or where they pressed the card that started it. Undefined when nobody is waiting on a channel. */
export function channelOf(event: EventRow | undefined): string | undefined {
  if (!event) return undefined
  try {
    const body = JSON.parse(event.body) as { via?: unknown; channel?: unknown }
    if (typeof body.via === 'string' && body.via) return body.via
    if (typeof body.channel === 'string' && body.channel) return body.channel
  } catch {
    // An event whose body is not JSON has no channel.
  }
  return undefined
}

// --- the two prompt sections ------------------------------------------------------------------------

/** The system prompt's section: the general style with the lane's over it. Nothing when every setting is on its default. */
export function systemSection({ config, paths, lane }: SectionContext): string | undefined {
  const { base, extras } = inForce(config, { lane })
  const words = wordsFor(config, paths)
  const said = lines(words, base, offDefault(base))
  if (!said.length && !extras.length) return undefined
  return [words.block('intro'), said.join('\n'), ...extras].filter(Boolean).join('\n\n')
}

/** The state block's section: what the channel this turn answers on changes. Nothing when it changes nothing, or no channel is known. */
export function stateSection({ config, paths, lane, event }: SectionContext): string | undefined {
  const channel = channelOf(event)
  if (!channel) return undefined
  const { full, changed, channelExtra } = inForce(config, { lane, channel })
  if (!changed.length && !channelExtra) return undefined
  const words = wordsFor(config, paths)
  // A default's words are said here, and only here: the system prompt may have said otherwise.
  // A channel may have an opening of its own in style.md ("## channel: voice"); the general one otherwise.
  const opening = words.block(`channel: ${channel.toLowerCase()}`, { channel }) || words.block('channel', { channel })
  return [opening, ...lines(words, full, changed), channelExtra].filter(Boolean).join('\n')
}

// After the character (200) and before the areas and memory files: it is part of who the assistant is for this owner.
registerSection({ name: 'style', where: 'system', order: 250, render: systemSection })
// Last in the state block, so it sits right before what the turn is asked.
registerSection({ name: 'style-channel', where: 'state', order: 950, render: stateSection })

/**
 * The style in force for a channel and a lane, as lines to add to a prompt: every setting
 * that is off its default, then the free text. Empty when there is nothing to say. For a part
 * that has the model write something the owner will read.
 */
export function styleFor(assistant: Assistant, where: { channel?: string; lane?: string } = {}): string {
  const { config, paths } = assistant
  const { full, extras, channelExtra } = inForce(config, where)
  return [...lines(wordsFor(config, paths), full, offDefault(full)), ...extras, channelExtra].filter(Boolean).join('\n')
}

provide('style.for', styleFor)
