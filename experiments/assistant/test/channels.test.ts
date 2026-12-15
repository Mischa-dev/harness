// The channels that only send: ntfy, webhook, Discord, Slack and desktop notifications.
// Each is driven through the assistant, so what is checked is what really goes out after the
// notify rules have had their say. HTTP and the notification programs are stand-ins.

import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fromZoned } from '../src/clock.ts'
import { checkConfig } from '../src/config.ts'
import { dashboardKey } from '../src/home.ts'
import type { Assistant, Card, Channel, PartCard } from '../src/assistant.ts'
import { desktopChannel, discordChannel, ntfyChannel, slackChannel, slackText, webhookChannel, type HttpPost } from '../src/parts/channels.ts'
import { channelKind, channelKindNames, registerCards, type PartCardInput } from '../src/registry.ts'
import type { Script } from '../src/engine.ts'
import { TZ, until, world, type Settings, type World } from './support.ts'

type Posted = { url: string; headers: Record<string, string>; raw: string; body: any }
/** A stand-in for the service on the other end. fail may return a status to answer with, or an Error to throw as fetch does. */
function service(fail?: (posted: Posted) => number | Error | undefined) {
  const posted: Posted[] = []
  const http: HttpPost = async (url, init) => {
    const entry = { url, headers: init.headers, raw: init.body, body: JSON.parse(init.body) }
    posted.push(entry)
    const failure = fail?.(entry)
    if (failure instanceof Error) throw failure
    return { ok: !failure, status: failure ?? 200 }
  }
  return { posted, http }
}

/** The model notifies with the title of the job it was woken for, and asks before a push. */
const script: Script = async ({ use, request }) => {
  const job = /has come due: "(.+?)"/.exec(request.prompt)?.[1]
  if (job) return (await use('notify', { text: job, urgency: job.startsWith('urgent') ? 'urgent' : 'normal' })).text
  if (/Sam says:\n\npush it/.test(request.prompt)) {
    await use('bash', { command: 'git push origin main' })
    return 'Waiting for your yes.'
  }
  if (/Sam says:\n\nask me/.test(request.prompt)) {
    await use('ask_owner', { question: 'Tea or coffee?', options: ['Tea', 'Coffee'] })
    return 'Asked.'
  }
  return 'A plain answer in the chat.'
}
/** Careful rules, so "push it" brings an approval card: these tests are about how a channel shows a card, not about which rules ask. */
const careful = { mode: 'careful', alwaysAsk: ['Bash(git push*)'] } as const
async function connect(make: () => Channel, options: { config?: Settings; at?: number } = {}): Promise<World & { job(title: string): Promise<void> }> {
  const w = world(script, { ...options, policy: { ...careful, alwaysAsk: [...careful.alwaysAsk] } })
  const channel = make()
  w.assistant.addChannel(channel)
  await channel.start?.(w.assistant)
  return {
    ...w,
    async job(title: string) {
      w.assistant.store.enqueue('job', 'background', { title, prompt: title })
      await w.assistant.settle()
      await new Promise((resolve) => setTimeout(resolve, 5)) // channels are told on the next turn of the event loop
    },
  }
}
const errors = (w: World) => w.assistant.store.activity(200).filter((a) => a.kind === 'error').map((a) => a.text)
const all = (w: World) => JSON.stringify(w.assistant.store.activity(500))

// --- ntfy ---

test('ntfy gets what the notify rules let out, and nothing else', async () => {
  const night = fromZoned({ y: 2026, mo: 12, d: 15, h: 2, mi: 0 }, TZ)
  const { posted, http } = service()
  const w = await connect(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'nyx-7Qp2' }, http), { at: night, config: { limits: { notifyPerDay: 2 } } })

  // Quiet hours: an ordinary notification waits, an urgent one goes through, and loudly.
  await w.job('backup finished')
  assert.equal(posted.length, 0)
  await w.job('urgent: the house is on fire')
  assert.equal(posted.length, 1)
  assert.deepEqual(posted[0]!.url, 'https://ntfy.sh/')
  assert.deepEqual(posted[0]!.body, { topic: 'nyx-7Qp2', title: 'Nyx', message: 'urgent: the house is on fire', markdown: true, priority: 5, tags: ['rotating_light'] })
  assert.equal(posted[0]!.headers.authorization, undefined)

  // Morning: what was held arrives as one ordinary notification.
  w.clock.set(fromZoned({ y: 2026, mo: 12, d: 15, h: 9, mi: 0 }, TZ))
  w.assistant.tick()
  await until(() => posted.length === 2, 'the held notification')
  assert.deepEqual([posted[1]!.body.message, posted[1]!.body.priority, posted[1]!.body.tags], ['backup finished', 3, undefined])
  // The day's limit is used up: the next one is held, and ntfy hears nothing.
  await w.job('one more thing')
  assert.equal(posted.length, 2, JSON.stringify(posted.map((p) => p.body)))

  // An answer in the chat is not a notification.
  w.assistant.receive('hello')
  await w.assistant.settle()
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(posted.length, 2)
})

test('ntfy cards open the dashboard and carry nothing that could approve', async () => {
  process.env.TEST_NTFY_TOKEN = 'tk_ntfy_secret_token'
  process.env.TEST_NTFY_TOPIC = 'private-topic-9x'
  try {
    const { posted, http } = service()
    const settings = { kind: 'ntfy', server: 'https://ntfy.example.net/', topicEnv: 'TEST_NTFY_TOPIC', tokenEnv: 'TEST_NTFY_TOKEN', dashboardUrl: 'https://nyx.example.net/', priority: { approval: 5 } }
    const w = await connect(() => ntfyChannel('phone', settings, http))
    w.assistant.receive('push it')
    await until(() => posted.length === 1, 'the approval card')
    const card = posted[0]!
    assert.equal(card.url, 'https://ntfy.example.net/')
    assert.equal(card.headers.authorization, 'Bearer tk_ntfy_secret_token')
    assert.deepEqual(card.body, {
      topic: 'private-topic-9x',
      title: 'Nyx needs your yes',
      message: 'git push origin main\n\n"git push" always needs a yes.\n\nAnswer in the dashboard.',
      markdown: true,
      priority: 5,
      tags: ['lock'],
      click: 'https://nyx.example.net/',
      actions: [{ action: 'view', label: 'Open the dashboard', url: 'https://nyx.example.net/' }],
    })
    // Nothing in the notification is a credential for the assistant.
    assert.equal(card.raw.includes(dashboardKey(w.paths)), false)
    await w.assistant.settle()

    w.assistant.receive('ask me')
    await until(() => posted.length === 2, 'the question card')
    assert.deepEqual([posted[1]!.body.title, posted[1]!.body.message, posted[1]!.body.priority], ['Nyx has a question', 'Tea or coffee?\n\n1. Tea\n2. Coffee\n\nAnswer in the dashboard.', 4])
    w.assistant.answer(1, 'Tea')
    await w.assistant.settle()

    // "cards": false keeps cards off a channel.
    const quiet = service()
    const w2 = await connect(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', cards: false }, quiet.http))
    w2.assistant.receive('push it')
    await w2.assistant.settle()
    await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(quiet.posted.length, 0)
  } finally {
    delete process.env.TEST_NTFY_TOKEN
    delete process.env.TEST_NTFY_TOPIC
  }
})

test('a long notification is cut for ntfy, by bytes', async () => {
  const { posted, http } = service()
  const w = await connect(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'abc' }, http))
  w.assistant.post('assistant', `${'Ünïcödé sentence number one. '.repeat(400)}`, null, 'notify', true)
  await until(() => posted.length === 1, 'the notification')
  const message = posted[0]!.body.message as string
  assert.ok(Buffer.byteLength(message) <= 3800 && message.length > 1000)
  assert.match(message, /one\. …$/)
})

test('a failure is reported without the address, the topic or the token', async () => {
  process.env.TEST_NTFY_TOKEN = 'tk_ntfy_secret_token'
  process.env.TEST_DISCORD_URL = 'https://discord.com/api/webhooks/123/SECRET-discord-part'
  try {
    const throwing = (posted: Posted) => Object.assign(new TypeError(`fetch failed for ${posted.url} with ${JSON.stringify(posted.headers)}`), { cause: { code: 'ECONNREFUSED' } })
    const ntfy = service(throwing)
    const w = await connect(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'secret-topic-name', tokenEnv: 'TEST_NTFY_TOKEN' }, ntfy.http))
    await w.job('something happened')
    await until(() => errors(w).length === 1, 'the failure in the activity list')
    assert.deepEqual(errors(w), ['Channel phone: ntfy could not be reached (ECONNREFUSED).'])

    const discord = service(() => 404)
    const w2 = await connect(() => discordChannel('chat', { kind: 'discord', urlEnv: 'TEST_DISCORD_URL' }, discord.http))
    await w2.job('something else happened')
    await until(() => errors(w2).length === 1, 'the failure in the activity list')
    assert.deepEqual(errors(w2), ['Channel chat: Discord answered HTTP 404.'])
    for (const text of [all(w), all(w2)]) for (const secret of ['tk_ntfy_secret_token', 'secret-topic-name', 'SECRET-discord-part', 'discord.com']) assert.equal(text.includes(secret), false, secret)
    // The owner still has the message in the conversation.
    assert.ok(w2.assistant.store.recentMessages(5).some((m) => m.text === 'something else happened'))
  } finally {
    delete process.env.TEST_NTFY_TOKEN
    delete process.env.TEST_DISCORD_URL
  }
})

// --- webhook ---

test('a webhook gets a signed JSON body', async () => {
  process.env.TEST_HOOK_SECRET = 'hook-signing-secret'
  process.env.TEST_HOOK_TOKEN = 'hook-bearer-token'
  try {
    const { posted, http } = service()
    const settings = { kind: 'webhook', url: 'http://192.168.1.10:8123/api/webhook/nyx', secretEnv: 'TEST_HOOK_SECRET', headers: { Authorization: 'Bearer ${TEST_HOOK_TOKEN}' } }
    const w = await connect(() => webhookChannel('home', settings, http))
    await w.job('the washing machine is done')
    assert.equal(posted.length, 1)
    const sent = posted[0]!
    assert.equal(sent.url, 'http://192.168.1.10:8123/api/webhook/nyx')
    assert.deepEqual({ ...sent.body, message: { ...sent.body.message, id: 0, event: 0 } }, { channel: 'home', kind: 'message', title: 'Nyx', text: 'the washing machine is done', at: new Date(w.clock.now()).toISOString(), message: { id: 0, role: 'assistant', event: 0 } })
    // The receiver checks the signature over the bytes it got, with the secret both sides hold.
    assert.equal(sent.headers['x-assistant-signature'], `sha256=${createHmac('sha256', 'hook-signing-secret').update(sent.raw).digest('hex')}`)
    assert.equal(sent.headers.authorization, 'Bearer hook-bearer-token')
    assert.equal(sent.headers['content-type'], 'application/json')

    // A card arrives whole, for a receiver that wants to show it its own way.
    w.assistant.receive('push it')
    await until(() => posted.length === 2, 'the card')
    assert.deepEqual([posted[1]!.body.kind, posted[1]!.body.card.type, posted[1]!.body.card.summary], ['approval', 'approval', 'git push origin main'])

    // A secret that is named but missing stops the channel: it never sends unsigned instead.
    delete process.env.TEST_HOOK_SECRET
    assert.throws(() => webhookChannel('home', settings, http), /environment variable TEST_HOOK_SECRET is not set/)
    assert.throws(() => webhookChannel('home', { kind: 'webhook', url: 'ftp://example.com' }, http), /needs "url"/)
    assert.throws(() => webhookChannel('home', { kind: 'webhook', url: 'https://example.com/hook', secretEnv: 'the secret itself!' }, http), /name of an environment variable/)
  } finally {
    delete process.env.TEST_HOOK_SECRET
    delete process.env.TEST_HOOK_TOKEN
  }
})

// --- Discord and Slack ---

test('Discord gets the text in pieces it accepts, and nobody is pinged', async () => {
  process.env.TEST_DISCORD_URL = 'https://discord.com/api/webhooks/123/abc'
  try {
    const { posted, http } = service()
    const w = await connect(() => discordChannel('chat', { kind: 'discord', urlEnv: 'TEST_DISCORD_URL', username: 'Nyx', dashboardUrl: 'https://nyx.example.net/' }, http))
    await w.job('@everyone the build is **green**')
    assert.deepEqual(posted.map((p) => [p.url, p.body]), [['https://discord.com/api/webhooks/123/abc', { content: '@everyone the build is **green**\n<https://nyx.example.net/>', allowed_mentions: { parse: [] }, username: 'Nyx' }]])

    const long = Array.from({ length: 30 }, (_v, i) => `Paragraph ${i}. ${'word '.repeat(120).trim()}.`).join('\n\n')
    w.assistant.post('assistant', long, null, 'notify', true)
    await until(() => posted.length === 6, 'five pieces')
    const parts = posted.slice(1).map((p) => p.body.content as string)
    assert.ok(parts.every((p) => p.length <= 2000))
    assert.ok(parts.slice(0, 4).every((p) => /^Paragraph \d+\./.test(p) && p.endsWith('word.')))
    assert.match(parts[4]!, /\(Cut here\. The whole text is in the dashboard\.\)$/)
    assert.throws(() => discordChannel('chat', { kind: 'discord' }, http), /needs "urlEnv"/)
  } finally {
    delete process.env.TEST_DISCORD_URL
  }
})

test('Slack gets its own kind of formatting, with its special characters escaped', async () => {
  process.env.TEST_SLACK_URL = 'https://hooks.slack.com/services/T0/B0/abc'
  try {
    assert.equal(slackText('# Done\n\n**Bold** and *italic* and ~~gone~~, see [the log](https://example.com/a?b=1&c=2).\n- one <!channel>\n- `a < b`'), '*Done*\n\n*Bold* and _italic_ and ~gone~, see <https://example.com/a?b=1&amp;c=2|the log>.\n• one &lt;!channel&gt;\n• `a &lt; b`')
    assert.equal(slackText('```js\nif (a < b) { **x** }\n```'), '```\nif (a &lt; b) { **x** }\n```')
    const { posted, http } = service()
    const w = await connect(() => slackChannel('work', { kind: 'slack', urlEnv: 'TEST_SLACK_URL' }, http))
    w.assistant.receive('push it')
    await until(() => posted.length === 1, 'the card')
    assert.deepEqual(posted.map((p) => [p.url, p.body]), [['https://hooks.slack.com/services/T0/B0/abc', { text: '*Nyx needs your yes*\ngit push origin main\n\n"git push" always needs a yes.\n\nAnswer in the dashboard.' }]])
  } finally {
    delete process.env.TEST_SLACK_URL
  }
})

// --- desktop ---

test('a desktop notification hands the text over as arguments, never as a command', async () => {
  const hostile = '-rf $(rm -rf ~) `id`; echo "pwned" && <b>x</b>'
  const ran: { file: string; args: string[] }[] = []
  const run = async (file: string, args: string[]) => void ran.push({ file, args })

  const linux = await connect(() => desktopChannel('desk', { kind: 'desktop' }, run, 'linux'))
  linux.assistant.post('assistant', hostile, null, 'notify', true)
  await until(() => ran.length === 1, 'notify-send')
  assert.deepEqual(ran[0], { file: 'notify-send', args: ['--app-name', 'Nyx', '--urgency', 'normal', '--', 'Nyx', hostile] })

  const mac = await connect(() => desktopChannel('desk', { kind: 'desktop' }, run, 'darwin'))
  mac.assistant.post('assistant', hostile, null, 'notify', true)
  await until(() => ran.length === 2, 'osascript')
  assert.deepEqual(ran[1], { file: 'osascript', args: ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', 'Nyx', hostile] })

  // Anywhere else it does nothing, and says so once.
  const other = await connect(() => desktopChannel('desk', { kind: 'desktop' }, run, 'win32'))
  other.assistant.post('assistant', 'hello', null, 'notify', true)
  other.assistant.post('assistant', 'hello again', null, 'notify', true)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(ran.length, 2)
  assert.deepEqual(other.assistant.store.activity(50).filter((a) => a.kind === 'channel').map((a) => a.text), ['Channel "desk": desktop notifications work on Linux and macOS only, so this channel stays quiet here.'])
  assert.deepEqual(errors(other), [])

  // The program is not installed: one line, then silence.
  let tries = 0
  const missing = await connect(() => desktopChannel('desk', { kind: 'desktop' }, async () => {
    tries++
    throw Object.assign(Error('spawn notify-send ENOENT'), { code: 'ENOENT' })
  }, 'linux'))
  missing.assistant.post('assistant', 'one', null, 'notify', true)
  await until(() => missing.assistant.store.activity(50).some((a) => /not installed/.test(a.text)), 'the one line')
  for (const text of ['two', 'three']) missing.assistant.post('assistant', text, null, 'notify', true)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(tries, 1)
  assert.deepEqual(missing.assistant.store.activity(50).filter((a) => a.kind === 'channel').map((a) => a.text), ['Channel "desk": notify-send is not installed on this machine, so there are no desktop notifications.'])
  assert.deepEqual(errors(missing), [])
})

// --- cards that add-on parts put up ---

/** A part with cards, for these tests: what it shows is set per assistant. */
const shown = new WeakMap<Assistant, PartCardInput[]>()
registerCards({ part: 'handover', cards: (assistant) => shown.get(assistant) ?? [], act: () => ({ ok: true, text: 'Done.' }) })

test('a card from a part goes out as its title and its text, and its longer text never leaves on a channel that only sends', async () => {
  process.env.TEST_PART_DISCORD = 'https://discord.com/api/webhooks/1/part'
  process.env.TEST_PART_SLACK = 'https://hooks.slack.com/services/T/B/part'
  try {
    const ntfy = service()
    const hook = service()
    const discord = service()
    const slack = service()
    const ran: { file: string; args: string[] }[] = []
    const link = 'https://nyx.example.net/'
    const w = world(script)
    const channels = [
      ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', dashboardUrl: link }, ntfy.http),
      webhookChannel('home', { kind: 'webhook', url: 'https://hook.example.net/in' }, hook.http),
      discordChannel('chat', { kind: 'discord', urlEnv: 'TEST_PART_DISCORD', dashboardUrl: link }, discord.http),
      slackChannel('work', { kind: 'slack', urlEnv: 'TEST_PART_SLACK' }, slack.http),
      desktopChannel('desk', { kind: 'desktop' }, async (file, args) => void ran.push({ file, args }), 'linux'),
    ]
    for (const channel of channels) {
      w.assistant.addChannel(channel)
      await channel.start?.(w.assistant)
    }
    const detail = 'DRAFT-WORDS: Dear Dana, the door code is 4711.'
    shown.set(w.assistant, [{ id: 'h-1', title: "Dana's assistant asks for the plumber's number", text: 'It says Dana needs it today. Nothing is shared until you say so.', detail, actions: [{ id: 'accept', label: 'Share it', primary: true }, { id: 'no', label: 'No' }], created: w.clock.now() }])
    w.assistant.changed('cards')
    await until(() => ntfy.posted.length === 1 && hook.posted.length === 1 && discord.posted.length === 1 && slack.posted.length === 1 && ran.length === 1, 'the card on all five')

    const words = 'It says Dana needs it today. Nothing is shared until you say so.\n\nAnswer in the dashboard.'
    const title = "Dana's assistant asks for the plumber's number"
    assert.deepEqual(ntfy.posted[0]!.body, { topic: 'abc', title, message: words, markdown: true, priority: 3, click: link, actions: [{ action: 'view', label: 'Open the dashboard', url: link }] })
    // A webhook gets what tells the card apart, its title and its text: not the longer text, and not the buttons.
    assert.deepEqual(hook.posted[0]!.body, { channel: 'home', kind: 'card', title, text: words, at: new Date(w.clock.now()).toISOString(), card: { type: 'part', part: 'handover', id: 'h-1', title, text: 'It says Dana needs it today. Nothing is shared until you say so.', created: w.clock.now() } })
    assert.equal(discord.posted[0]!.body.content, `**${title}**\n${words}\n<${link}>`)
    assert.equal(slack.posted[0]!.body.text, `*${title}*\n${words}`)
    assert.deepEqual(ran[0], { file: 'notify-send', args: ['--app-name', 'Nyx', '--urgency', 'normal', '--', title, words] })
    for (const sent of [...ntfy.posted, ...hook.posted, ...discord.posted, ...slack.posted]) assert.equal(sent.raw.includes('DRAFT-WORDS') || sent.raw.includes('4711'), false, 'the longer text stays here')
    assert.equal(JSON.stringify(ran).includes('4711'), false)

    // The same card is sent once, however often the list is looked at.
    w.assistant.changed('cards')
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(ntfy.posted.length, 1)

    // A card with nothing to press and no text is only pointed to, and one with no title goes out under the assistant's name.
    shown.set(w.assistant, [{ id: 'h-2', title: 'The handover to Dana is done', text: '', detail, actions: [], created: w.clock.now() }, { id: 'h-3', title: ' ', text: 'Something to look at.', actions: [], created: w.clock.now() }])
    w.assistant.changed('cards')
    await until(() => ntfy.posted.length === 3, 'the two cards')
    assert.deepEqual(ntfy.posted.slice(1).map((p) => [p.body.title, p.body.message]), [['The handover to Dana is done', 'It is in the dashboard.'], ['Nyx', 'Something to look at.\n\nIt is in the dashboard.']])
    assert.equal(hook.posted.slice(1).some((p) => p.raw.includes('4711')), false)
    assert.deepEqual(errors(w), [])
  } finally {
    delete process.env.TEST_PART_DISCORD
    delete process.env.TEST_PART_SLACK
  }
})

test('a question or an idea written after outside content was read says so', async () => {
  const { posted, http } = service()
  const w = world(script)
  const channel = ntfyChannel('phone', { kind: 'ntfy', topic: 'abc' }, http)
  await channel.start?.(w.assistant)
  await channel.card!({ type: 'question', id: 7, question: 'Send the list to Tom?', options: [], outside: true, created: 0 })
  await channel.card!({ type: 'pitch', id: 8, title: 'Sort the invoices', why: 'A mail asked for them.', plan: 'p', effort: '', outside: true, created: 0 })
  await channel.card!({ type: 'pitch', id: 9, title: 'Water the plants', why: 'It is dry.', plan: 'p', effort: '', outside: false, created: 0 })
  assert.deepEqual(posted.map((p) => p.body.message), [
    'Send the list to Tom?\n\nIt was written after reading outside content.\n\nAnswer in the dashboard.',
    'Sort the invoices\n\nA mail asked for them.\n\nIt was written after reading outside content.\n\nAnswer in the dashboard.',
    'Water the plants\n\nIt is dry.\n\nAnswer in the dashboard.',
  ])
})

// --- settings ---

test('the kinds are registered, accept their settings in config.json, and refuse a dashboard link that holds the key', () => {
  for (const kind of ['telegram', 'ntfy', 'webhook', 'discord', 'slack', 'desktop']) assert.ok(channelKindNames().includes(kind), kind)
  assert.deepEqual(checkConfig({ channels: { phone: { kind: 'ntfy', topic: 'abc', priority: { approval: 5 } }, desk: { kind: 'desktop', enabled: false } } }), [])
  assert.equal(channelKind('ntfy')!({ kind: 'ntfy', topic: 'abc' }, 'phone').name, 'phone')
  assert.throws(() => channelKind('ntfy')!({ kind: 'ntfy' }, 'phone'), /needs "topic"/)
  assert.throws(() => channelKind('ntfy')!({ kind: 'ntfy', topic: 'has spaces' }, 'phone'), /needs "topic"/)
  assert.throws(() => channelKind('ntfy')!({ kind: 'ntfy', topic: 'abc', priority: { approval: 9 } }, 'phone'), /number from 1 to 5/)
  assert.throws(() => channelKind('ntfy')!({ kind: 'ntfy', topic: 'abc', dashboardUrl: 'https://nyx.example.net/?key=abc123' }, 'phone'), /without the key/)
  assert.throws(() => channelKind('slack')!({ kind: 'slack', urlEnv: 'TEST_SLACK_URL_NOT_SET' }, 'work'), /environment variable TEST_SLACK_URL_NOT_SET is not set/)
})

// --- what the settings and the words file change ---

const approvalCard = (detail: string): Card => ({ type: 'approval', id: 5, tool: 'edit', rule: '', lane: 'chat', summary: 'Edit notes.md', detail, reason: 'It changes a file outside the workspace.', outside: false, offerAlways: false, created: 0 })
const partCard = (detail: string): PartCard => ({ type: 'part', part: 'handover', id: 'h-9', title: 'A draft for Dana', text: 'Ready to send.', detail, actions: [{ id: 'send', label: 'Send' }], created: 0 })

test('"cardDetail" decides how much of a card\'s longer text a channel is given, and a webhook sends an approval whole only by default', async () => {
  const diff = `DIFF-START\n${'- old line\n+ new line\n'.repeat(40)}DIFF-END`
  const draft = 'DRAFT-WORDS: Dear Dana, the door code is 4711.'
  const w = world(script)
  const webhook = async (cardDetail?: unknown) => {
    const { posted, http } = service()
    const channel = webhookChannel('home', { kind: 'webhook', url: 'https://hook.example.net/in', ...(cardDetail !== undefined ? { cardDetail } : {}) }, http)
    await channel.start?.(w.assistant)
    await channel.card!(approvalCard(diff))
    await channel.card!(partCard(draft))
    return posted
  }
  // As shipped: the approval's diff arrives whole, the part's draft does not arrive.
  const shipped = await webhook()
  assert.equal(shipped[0]!.body.card.detail, diff)
  assert.equal('detail' in shipped[1]!.body.card, false)
  assert.equal(shipped[1]!.raw.includes('4711'), false)
  // false: neither leaves, and the words never held them.
  const none = await webhook(false)
  assert.equal(none[0]!.body.card.detail, '')
  assert.equal(none.some((p) => p.raw.includes('DIFF-START') || p.raw.includes('4711')), false)
  assert.equal(none[0]!.body.card.summary, 'Edit notes.md')
  // A number: the start of it, cut where a line ends.
  const some = await webhook(200)
  assert.ok(some[0]!.body.card.detail.startsWith('DIFF-START\n- old line') && some[0]!.body.card.detail.endsWith(' …') && some[0]!.body.card.detail.length <= 202)
  assert.equal(some[0]!.raw.includes('DIFF-END'), false)
  assert.equal(some[1]!.body.card.detail, draft)
  // One rule each: the draft goes, the diff stays.
  const each = await webhook({ approval: false, part: true })
  assert.equal(each[0]!.raw.includes('DIFF-START'), false)
  assert.equal(each[1]!.body.card.detail, draft)
  assert.equal(each[1]!.body.text, 'Ready to send.\n\nAnswer in the dashboard.', 'a webhook carries the longer text in the card, not in the words')

  // A channel that sends words gets none of it by default, and puts what the setting allows before the last line.
  const ntfy = service()
  const quiet = ntfyChannel('phone', { kind: 'ntfy', topic: 'abc' }, ntfy.http)
  const loud = ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', cardDetail: { approval: 60, part: true } }, ntfy.http)
  for (const channel of [quiet, loud]) await channel.start?.(w.assistant)
  await quiet.card!(approvalCard('rm -rf build'))
  await loud.card!(approvalCard('rm -rf build'))
  await loud.card!(partCard(draft))
  assert.deepEqual(ntfy.posted.map((p) => p.body.message), [
    'Edit notes.md\n\nIt changes a file outside the workspace.\n\nAnswer in the dashboard.',
    'Edit notes.md\n\nrm -rf build\n\nIt changes a file outside the workspace.\n\nAnswer in the dashboard.',
    `Ready to send.\n\n${draft}\n\nAnswer in the dashboard.`,
  ])
  assert.throws(() => webhookChannel('home', { kind: 'webhook', url: 'https://hook.example.net/in', cardDetail: 'everything' }, service().http), /"cardDetail" says how much/)
  assert.throws(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', cardDetail: { ideas: true } }, service().http), /"cardDetail" says how much/)
})

test('"only" limits a channel to the kinds of thing it names', async () => {
  const { posted, http } = service()
  const w = await connect(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', only: ['approval', 'error'] }, http))
  await w.job('the washing machine is done')
  assert.equal(posted.length, 0, 'a plain message is not among them')
  w.assistant.receive('ask me')
  await w.assistant.settle()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(posted.length, 0, 'nor is a question')
  w.assistant.receive('push it')
  await until(() => posted.length === 1, 'the approval')
  assert.equal(posted[0]!.body.title, 'Nyx needs your yes')
  assert.throws(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', only: ['approvals'] }, http), /"only" is a list/)
  assert.throws(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', only: 'approval' }, http), /"only" is a list/)
})

test('how long a text may be, how many posts it becomes, and the signs each kind carries are settings', async () => {
  process.env.TEST_LIMIT_DISCORD = 'https://discord.com/api/webhooks/1/limit'
  try {
    const long = Array.from({ length: 400 }, (_v, i) => `Sentence number ${i} of a long report.`).join(' ')
    const ntfy = service()
    const discord = service()
    const ran: { file: string; args: string[] }[] = []
    const w = world(script)
    const channels = [
      ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', maxChars: 300, tags: { message: 'bell', error: '' } }, ntfy.http),
      discordChannel('chat', { kind: 'discord', urlEnv: 'TEST_LIMIT_DISCORD', maxPosts: 2 }, discord.http),
      desktopChannel('desk', { kind: 'desktop', maxChars: 200, urgency: { message: 'low', error: 'critical' } }, async (file, args) => void ran.push({ file, args }), 'linux'),
    ]
    for (const channel of channels) await channel.start?.(w.assistant)
    for (const channel of channels) await channel.message!({ id: 1, role: 'assistant', text: long, created: 0, event: null, channel: 'notify' }, true)
    for (const channel of channels) await channel.message!({ id: 2, role: 'assistant', text: 'It broke.', created: 0, event: null, channel: 'error' }, true)
    assert.ok(ntfy.posted[0]!.body.message.length <= 300 && ntfy.posted[0]!.body.message.endsWith(' …'))
    assert.deepEqual(ntfy.posted[0]!.body.tags, ['bell'])
    assert.equal('tags' in ntfy.posted[1]!.body, false, 'an empty tag name shows no sign')
    assert.equal(discord.posted.length, 3, 'two posts for the long text, one for the short')
    assert.match(discord.posted[1]!.body.content, /\n\n\(Cut here\. The whole text is in the dashboard\.\)$/)
    assert.ok(ran[0]!.args.at(-1)!.length <= 200)
    assert.deepEqual([ran[0]!.args[3], ran[1]!.args[3]], ['low', 'critical'])

    assert.throws(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', maxChars: 9000 }, ntfy.http), /"maxChars" is a whole number from 200 to 3500/)
    assert.throws(() => ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', tags: { message: 'not a tag!' } }, ntfy.http), /"tags" of an ntfy channel/)
    assert.throws(() => discordChannel('chat', { kind: 'discord', urlEnv: 'TEST_LIMIT_DISCORD', maxPosts: 0 }, discord.http), /"maxPosts" is a whole number from 1 to 20/)
    assert.throws(() => desktopChannel('desk', { kind: 'desktop', urgency: { message: 'loud' } }, async () => {}, 'linux'), /"urgency" of a desktop channel/)
  } finally {
    delete process.env.TEST_LIMIT_DISCORD
  }
})

test('a words file changes the sentences these channels add', async () => {
  const { posted, http } = service()
  const w = world(script)
  writeFileSync(join(w.paths.root, 'words.json'), JSON.stringify({ 'channels.answer': 'Antwoord in het dashboard.', 'channels.approval-title': '{{name}} vraagt je ja', 'channels.open': 'Open het dashboard' }))
  const channel = ntfyChannel('phone', { kind: 'ntfy', topic: 'abc', dashboardUrl: 'https://nyx.example.net/' }, http)
  await channel.start?.(w.assistant)
  await channel.card!(approvalCard(''))
  assert.equal(posted[0]!.body.title, 'Nyx vraagt je ja')
  assert.equal(posted[0]!.body.message, 'Edit notes.md\n\nIt changes a file outside the workspace.\n\nAntwoord in het dashboard.')
  assert.equal(posted[0]!.body.actions[0].label, 'Open het dashboard')
})
