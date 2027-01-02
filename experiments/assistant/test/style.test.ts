// Style: how the model is told to write, as settings. These tests pin that the defaults change
// nothing, that each setting reaches the prompt, which override wins, and that the words come
// from the prompt file rather than the code.

import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkConfig } from '../src/config.ts'
import { builtinPrompts } from '../src/home.ts'
import { stateBlock, systemPrompt } from '../src/prompt.ts'
import { use } from '../src/registry.ts'
import type { EventRow } from '../src/store.ts'
import { CHOICES, STYLE_DEFAULTS, channelOf, styleFor } from '../src/parts/style.ts'
import { world, type Settings } from './support.ts'

const style = (value: Record<string, unknown>): { config: Settings } => ({ config: { settings: { style: value } } as Settings })
const builtin = readFileSync(join(builtinPrompts, 'style.md'), 'utf8')
/** The built-in words of one block, as the model is told them (the owner's name filled in). */
const block = (name: string) => {
  const at = builtin.indexOf(`## ${name}\n`)
  assert.ok(at >= 0, `prompts/style.md has a "## ${name}" block`)
  const rest = builtin.slice(at + name.length + 4)
  return rest.slice(0, rest.search(/\n## |$/)).trim().replaceAll('{{owner}}', 'Sam')
}
const event = (body: Record<string, unknown>, kind = 'chat'): EventRow => ({ id: 0, kind, lane: 'chat', body: JSON.stringify(body) }) as unknown as EventRow

test('with every setting on its default, the prompts are what they were before style existed', () => {
  const { assistant } = world(() => 'ok')
  const system = systemPrompt(assistant, 'chat')
  assert.doesNotMatch(system, /How you write to Sam/)
  for (const [key, values] of Object.entries(CHOICES)) for (const value of values) assert.ok(!system.includes(block(`${key}: ${value}`)), `${key}: ${value} is not said`)
  // Defaults spelled out in config.json are no different from leaving them out.
  const spelled = world(() => 'ok', style({ ...STYLE_DEFAULTS, channels: { telegram: {} }, lanes: { background: {} } })).assistant
  const homeless = (text: string, root: string) => text.replaceAll(root, '<home>')
  assert.equal(homeless(systemPrompt(spelled, 'chat'), spelled.paths.root), homeless(system, assistant.paths.root))
  assert.doesNotMatch(stateBlock(spelled, { lane: 'chat', event: event({ text: 'hi', channel: 'telegram' }), fresh: false }), /reads you on/)
  assert.equal(styleFor(spelled, { channel: 'telegram', lane: 'background' }), '')
})

test('each setting puts its own words in the system prompt', () => {
  for (const [key, values] of Object.entries(CHOICES))
    for (const value of values) {
      if (STYLE_DEFAULTS[key as keyof typeof STYLE_DEFAULTS] === value) continue
      const system = systemPrompt(world(() => 'ok', style({ [key]: value })).assistant, 'chat')
      assert.ok(system.includes(block('intro').split('\n')[0]!), `${key}: ${value} brings the heading`)
      assert.ok(system.includes(block(`${key}: ${value}`)), `${key}: ${value} is said`)
    }
  const system = systemPrompt(world(() => 'ok', style({ language: 'Spanish', extra: 'Call me Sammy.' })).assistant, 'chat')
  assert.match(system, /Write in Spanish, whatever language Sam/)
  assert.match(system, /Call me Sammy\./)
  // The free text alone is enough to say something.
  assert.match(systemPrompt(world(() => 'ok', style({ extra: 'No puns.' })).assistant, 'chat'), /How you write to Sam[\s\S]*No puns\./)
})

test('a channel or a lane changes the style there, and the channel wins when both set the same thing', async () => {
  const settings = style({
    length: 'thorough',
    tone: 'warm',
    channels: { telegram: { length: 'brief', format: 'plain' }, phone: { emoji: 'never' } },
    lanes: { background: { length: 'normal', tone: 'dry', extra: 'Reports are read on a lock screen.' } },
  })
  const { assistant } = world(() => 'ok', { config: { ...settings.config, channels: { phone: { kind: 'telegram', tokenEnv: 'NO_SUCH_TOKEN', chat: '1' } } } as Settings })

  // A lane's style is in that lane's system prompt, over the general one.
  const chat = systemPrompt(assistant, 'chat')
  const background = systemPrompt(assistant, 'background')
  assert.ok(chat.includes(block('length: thorough')) && chat.includes(block('tone: warm')))
  assert.ok(background.includes(block('tone: dry')) && !background.includes(block('tone: warm')))
  assert.ok(!background.includes(block('length: thorough')), 'the lane set length back to normal, which adds nothing')
  assert.match(background, /lock screen/)
  assert.doesNotMatch(chat, /lock screen/)

  // A channel's style is in the state block of a turn that answers on it.
  const onTelegram = stateBlock(assistant, { lane: 'chat', event: event({ text: 'hi', channel: 'telegram' }), fresh: false })
  assert.match(onTelegram, /This turn Sam reads you on telegram/)
  assert.ok(onTelegram.includes(block('length: brief')) && onTelegram.includes(block('format: plain')))
  assert.ok(!onTelegram.includes(block('tone: warm')), 'only what the channel changes is said again')
  // A channel named "phone" of kind telegram takes its own entry before its kind's.
  const onPhone = stateBlock(assistant, { lane: 'chat', event: event({ text: 'hi', channel: 'phone' }), fresh: false })
  assert.ok(onPhone.includes(block('emoji: never')) && !onPhone.includes(block('length: brief')))
  // A yes pressed on a channel answers there too; a turn nobody waits on has no channel.
  assert.equal(channelOf(event({ approval: 3, via: 'telegram' }, 'approved')), 'telegram')
  assert.equal(channelOf(event({ routine: 'morning' }, 'routine')), undefined)
  assert.doesNotMatch(stateBlock(assistant, { lane: 'chat', event: event({ text: 'hi', channel: 'dashboard' }), fresh: false }), /reads you on/)

  // Both apply: the channel wins over the lane on the same setting, and the lane's other settings stay.
  const both = styleFor(assistant, { channel: 'telegram', lane: 'background' })
  assert.ok(both.includes(block('length: brief')), 'channel over lane on length')
  assert.ok(both.includes(block('tone: dry')), 'the lane still sets the tone')
  assert.match(both, /lock screen/)
  const backgroundOnTelegram = stateBlock(assistant, { lane: 'background', event: event({ text: 'x', channel: 'telegram' }), fresh: false })
  assert.ok(backgroundOnTelegram.includes(block('length: brief')))

  // Other parts reach the same function by name.
  assert.equal(use<typeof styleFor>('style.for')!(assistant, { channel: 'telegram' }), styleFor(assistant, { channel: 'telegram' }))

  // End to end: a message on Telegram gets the general style in the system prompt and the channel's in the turn.
  const w = world(() => 'ok', settings)
  w.assistant.receive('hello', 'telegram')
  await w.assistant.settle()
  const request = w.engine.requests[0]!
  assert.ok(request.system.includes(block('length: thorough')))
  assert.ok(request.prompt.includes(block('length: brief')))
})

test('the words come from the prompt file, so a home can change what a choice means', () => {
  const w = world(() => 'ok', style({ length: 'brief', tone: 'dry' }))
  mkdirSync(join(w.paths.root, 'prompts'), { recursive: true })
  writeFileSync(join(w.paths.root, 'prompts', 'style.md'), 'A note for me.\n\n## length: brief\n- Twelve words at most, {{owner}}.\n\n## intro\n')
  const system = systemPrompt(w.assistant, 'chat')
  assert.match(system, /Twelve words at most, Sam\./)
  assert.ok(!system.includes(block('length: brief')))
  // A block the home's copy leaves out keeps the built-in words; one it leaves empty says nothing.
  assert.ok(system.includes(block('tone: dry')))
  assert.doesNotMatch(system, /How you write to Sam/)
  assert.doesNotMatch(system, /A note for me/)
})

test('a wrong style setting is refused with a line that says where and what', () => {
  const lines = (value: Record<string, unknown>) => checkConfig({ settings: { style: value } }).join('\n')
  assert.match(lines({ length: 'tiny' }), /settings\.style\.length/)
  assert.match(lines({ tone: 'grumpy' }), /settings\.style\.tone/)
  assert.match(lines({ channels: { telegram: { emoji: 'always' } } }), /settings\.style\.channels\.telegram\.emoji/)
  assert.match(lines({ colour: 'blue' }), /settings\.style.*colour/)
  assert.match(lines({ lanes: { nightly: { length: 'brief' } } }), /settings\.style\.lanes\.nightly: there is no lane called "nightly"\. The lanes are: chat, background, worker/)
  assert.deepEqual(checkConfig({ settings: { style: { length: 'brief', channels: { telegram: { format: 'plain' } }, lanes: { background: { tone: 'dry' } } } } }), [])
})
