// Telegram, driven by a stand-in for the Bot API: updates go in, and the calls the channel
// makes are recorded and checked. No request leaves this machine and no real model runs.

import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { channelKind } from '../src/registry.ts'
import { splitMessage, telegramChannel, telegramHtml, type TelegramSettings } from '../src/telegram.ts'
import type { Script } from '../src/engine.ts'
import { until, world, type World } from './support.ts'

const TOKEN = '123456:TEST-secret-token'
const ENV = 'TEST_TELEGRAM_BOT_TOKEN'
type Call = { method: string; params: any }

/** A stand-in for api.telegram.org. replies.<method> may return what Telegram would answer, or an Error to throw as fetch does. */
function botApi() {
  const calls: Call[] = []
  const polls: any[] = []
  const batches: unknown[][] = []
  const downloads: string[] = []
  const files: Record<string, { path: string; bytes: Uint8Array; stated?: number }> = {}
  const replies: Record<string, (params: any) => unknown> = {}
  let wake: (() => void) | undefined
  let messageId = 100
  const fetcher = async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => {
    assert.ok(url.startsWith(`https://api.telegram.org/bot${TOKEN}/`) || url.startsWith(`https://api.telegram.org/file/bot${TOKEN}/`), 'every call goes to Telegram with the token')
    const answer = (data: unknown) => ({ ok: (data as { ok?: boolean }).ok !== false, status: (data as { error_code?: number }).error_code ?? 200, json: async () => data })
    if (url.includes('/file/bot')) {
      const path = url.split(`bot${TOKEN}/`)[1]!
      const file = Object.values(files).find((f) => f.path === path)
      if (!file) return { ok: false, status: 404, json: async () => ({}) }
      downloads.push(path)
      async function* body() {
        for (let i = 0; i < file!.bytes.length; i += 1000) yield file!.bytes.subarray(i, i + 1000)
      }
      return { ok: true, status: 200, json: async () => ({}), body: body() }
    }
    const method = url.split('/').pop()!
    const params = JSON.parse(init?.body ?? '{}')
    if (method === 'getUpdates') polls.push(params)
    else calls.push({ method, params })
    const scripted = replies[method]?.(params)
    if (scripted instanceof Error) throw scripted
    if (scripted !== undefined) return answer(scripted)
    if (method === 'getUpdates') {
      while (!batches.length)
        await new Promise<void>((resolve, reject) => {
          wake = resolve
          init?.signal?.addEventListener('abort', () => reject(Error(`aborted ${url}`)), { once: true })
        })
      return answer({ ok: true, result: batches.shift() })
    }
    if (method === 'getFile') {
      const file = files[params.file_id]
      return answer(file ? { ok: true, result: { file_id: params.file_id, file_path: file.path, file_size: file.stated ?? file.bytes.length } } : { ok: false, error_code: 400, description: 'Bad Request: file not found' })
    }
    return answer({ ok: true, result: method === 'sendMessage' ? { message_id: ++messageId } : true })
  }
  return {
    calls,
    polls,
    files,
    replies,
    downloads,
    fetcher,
    push(...updates: unknown[]) {
      batches.push(updates)
      wake?.()
    },
    sent: () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.params),
    of: (method: string) => calls.filter((c) => c.method === method).map((c) => c.params),
  }
}

let updateId = 0
const from = (chat: number, message: Record<string, unknown>) => ({ update_id: ++updateId, message: { message_id: 1000 + updateId, chat: { id: chat }, ...message } })
const said = (chat: number, text: string) => from(chat, { text })

/** A world with a Telegram channel on the stand-in. stop() ends its loop. */
async function connected(script: Script, settings: Partial<TelegramSettings> = {}, sleeps: number[] = []) {
  process.env[ENV] = TOKEN
  const api = botApi()
  const w = world(script)
  const channel = telegramChannel({ tokenEnv: ENV, chatId: '42', ...settings }, api.fetcher, 'telegram', { typingMs: 5, sleep: async (ms) => void sleeps.push(ms) })
  w.assistant.addChannel(channel)
  await channel.start!(w.assistant)
  return { api, w, channel, sleeps, stop: async () => void (await channel.stop!()) }
}
const everything = (w: World) => JSON.stringify([w.assistant.store.activity(500), w.assistant.store.recentMessages(100)])
const userTexts = (w: World) => w.assistant.store.recentMessages(50).filter((m) => m.role === 'user').map((m) => m.text)

// --- text ---

test('Markdown becomes the HTML Telegram accepts, and nothing in it can open a tag', () => {
  assert.equal(telegramHtml('**Done.** The _report_ is at [the site](https://example.com/a?b=1&c=2) and ~~old~~.'), '<b>Done.</b> The <i>report</i> is at <a href="https://example.com/a?b=1&amp;c=2">the site</a> and <s>old</s>.')
  assert.equal(telegramHtml('if a < b && c > d then <script>alert(1)</script>'), 'if a &lt; b &amp;&amp; c &gt; d then &lt;script&gt;alert(1)&lt;/script&gt;')
  // Code is left exactly as it is, and names with underscores are not turned into italics.
  assert.equal(telegramHtml('Run `rm -rf *.tmp && echo **done**` on my_file_name.txt or 2*3*4'), 'Run <code>rm -rf *.tmp &amp;&amp; echo **done**</code> on my_file_name.txt or 2*3*4')
  assert.equal(telegramHtml('```js\nconst a = 1 < 2 // **not bold**\n```\nafter'), '<pre><code class="language-js">const a = 1 &lt; 2 // **not bold**</code></pre>\nafter')
  assert.equal(telegramHtml('# Plan\n\n- one\n* two\n  - nested\n\n> quoted **line**\n> second\n\n---\nend'), '<b>Plan</b>\n\n• one\n• two\n  • nested\n\n<blockquote>quoted <b>line</b>\nsecond</blockquote>\n\n──────────\nend')
  assert.equal(telegramHtml('| a | b |\n| --- | --- |\n| 1 | <2> |\n\ntail'), '<pre>| a | b |\n| --- | --- |\n| 1 | &lt;2&gt; |</pre>\n\ntail')
  // A Python name is not bold, and bold italic nests the right way round.
  assert.equal(telegramHtml('see __init__.py and my_var, ***really***'), 'see __init__.py and my_var, <b><i>really</i></b>')
  // A link that is not a web address stays text, and a quote in an address cannot end the attribute.
  assert.equal(telegramHtml('[x](javascript:alert(1)) [y](https://e.com/"onclick="z)'), '[x](javascript:alert(1)) <a href="https://e.com/&quot;onclick=&quot;z">y</a>')
  assert.equal(telegramHtml('a code block that never ends\n```\nx < y'), 'a code block that never ends\n<pre>x &lt; y</pre>')
})

test('a long text is cut at paragraphs, and a code block is closed and opened again across the cut', () => {
  const paragraphs = Array.from({ length: 60 }, (_v, i) => `Paragraph ${i}. ${'word '.repeat(30).trim()}.`)
  const pieces = splitMessage(paragraphs.join('\n\n'), 1000)
  assert.ok(pieces.length > 5 && pieces.every((p) => p.length <= 1000))
  // Every piece starts and ends on a whole paragraph, and nothing is lost.
  assert.ok(pieces.every((p) => /^Paragraph \d+\./.test(p) && p.endsWith('word.')))
  assert.equal(pieces.join('\n\n'), paragraphs.join('\n\n'))

  const code = `Here it is:\n\n\`\`\`python\n${Array.from({ length: 80 }, (_v, i) => `    print(${i})  # line`).join('\n')}\n\`\`\`\n\nThat is all.`
  const cut = splitMessage(code, 600)
  assert.ok(cut.length > 2 && cut.every((p) => p.length <= 604))
  for (const piece of cut) assert.equal((piece.match(/^```/gm) ?? []).length % 2, 0, 'each piece closes the code it opens')
  assert.ok(cut.slice(1, -1).every((p) => p.startsWith('```python\n    print(')), 'the language and the indent carry over')
  assert.deepEqual(cut.join('\n').match(/print\(\d+\)/g), Array.from({ length: 80 }, (_v, i) => `print(${i})`))
  // No spaces to cut at: it still ends, and never splits one character in two.
  const emoji = splitMessage('😀'.repeat(500), 201)
  assert.ok(emoji.every((p) => p.length <= 201 && p.length % 2 === 0) && emoji.join('') === '😀'.repeat(500))
  assert.deepEqual(splitMessage('short', 4000), ['short'])
})

// --- who is heard ---

test('only the configured chats are heard: anyone else gets no answer and is counted', async () => {
  const { api, w, stop } = await connected(() => 'Hello from the model.', { chatId: '42', chatIds: ['77'] })
  try {
    api.push(said(666, 'I am a stranger. /status'), from(666, { photo: [{ file_id: 'p1', file_size: 10 }] }), { update_id: ++updateId, callback_query: { id: 'cb1', data: 'a:1:approve', message: { chat: { id: 666 }, message_id: 5 } } }, said(42, 'hi there'))
    await until(() => api.sent().some((s) => s.text === 'Hello from the model.'), 'the answer')
    assert.deepEqual(userTexts(w), ['hi there'])
    assert.equal(w.engine.requests.length, 1)
    assert.equal(w.assistant.store.kv('telegram:ignored'), '3')
    // Not one call names the stranger's chat: no message, no "typing", no answer to the button.
    assert.equal(JSON.stringify(api.calls).includes('666'), false)
    assert.equal(api.of('getFile').length, 0)
    assert.equal(api.of('answerCallbackQuery').length, 0)
    assert.equal(w.assistant.store.activity(100).filter((a) => /not yours/.test(a.text)).length, 1)

    // A second configured chat is answered where it wrote. Unprompted messages go to the first chat.
    api.push(said(77, 'and from the other chat'))
    await until(() => api.sent().filter((s) => s.text === 'Hello from the model.').length === 2, 'the second answer')
    assert.deepEqual(api.sent().filter((s) => s.text === 'Hello from the model.').map((s) => s.chat_id), ['42', '77'])
    w.assistant.post('assistant', 'Something came up.', null, 'notify', true)
    await until(() => api.sent().some((s) => s.text === 'Something came up.'), 'the notification')
    assert.equal(api.sent().find((s) => s.text === 'Something came up.')!.chat_id, '42')
  } finally {
    await stop()
  }
})

test('the channel kind checks its settings', () => {
  const make = channelKind('telegram')!
  assert.throws(() => make({ kind: 'telegram', chatId: '1' }, 'phone'), /needs "tokenEnv"/)
  assert.throws(() => make({ kind: 'telegram', tokenEnv: ENV }, 'phone'), /needs "chatId"/)
  assert.throws(() => make({ kind: 'telegram', tokenEnv: ENV, chatIds: 'me' }, 'phone'), /"chatIds"/)
  assert.equal(make({ kind: 'telegram', tokenEnv: ENV, chatIds: [1, 2] }, 'phone').name, 'phone')
})

// --- messages out ---

test('answers are sent formatted, fall back to plain text when Telegram refuses, and long ones go in pieces', async () => {
  const long = Array.from({ length: 40 }, (_v, i) => `**Point ${i}.** ${'text '.repeat(40).trim()}.`).join('\n\n')
  const { api, w, stop } = await connected(({ request }) => (/long/.test(request.prompt) ? long : /broken/.test(request.prompt) ? 'A **bold _mix** up_ <here>' : 'It is **done**: `a < b`.'))
  try {
    api.push(said(42, 'short one'))
    await until(() => api.sent().length === 1, 'the answer')
    assert.deepEqual(api.sent()[0], { chat_id: '42', text: 'It is <b>done</b>: <code>a &lt; b</code>.', parse_mode: 'HTML' })

    // Telegram refuses the formatting: the same text goes again, plain, exactly as the model wrote it.
    api.replies.sendMessage = (params) => (params.parse_mode ? { ok: false, error_code: 400, description: "Bad Request: can't parse entities: Unexpected end tag at byte offset 20" } : undefined)
    api.push(said(42, 'broken one'))
    await until(() => api.sent().some((s) => !s.parse_mode), 'the plain fallback')
    assert.deepEqual(api.sent().slice(-2).map((s) => [s.parse_mode, s.text.startsWith('A ')]), [['HTML', true], [undefined, true]])
    assert.equal(api.sent().at(-1)!.text, 'A **bold _mix** up_ <here>')
    delete api.replies.sendMessage

    const before = api.sent().length
    api.push(said(42, 'long one'))
    await until(() => api.sent().length >= before + 3, 'the pieces')
    await w.assistant.settle()
    const pieces = api.sent().slice(before)
    assert.ok(pieces.every((p) => p.text.length <= 4096 && p.parse_mode === 'HTML'))
    assert.ok(pieces.every((p) => /^<b>Point \d+\.<\/b>/.test(p.text) && p.text.endsWith('text.')), 'each piece is whole paragraphs')
    assert.equal(pieces.map((p) => p.text).join('\n\n').match(/<b>Point \d+\.<\/b>/g)!.length, 40)
  } finally {
    await stop()
  }
})

test('"typing" shows while a turn from Telegram runs, and stops when it ends', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const { api, w, stop } = await connected(async () => {
    await held
    return 'Finished.'
  })
  try {
    api.push(said(42, 'take your time'))
    await until(() => api.of('sendChatAction').length >= 3, 'typing to be renewed')
    assert.deepEqual(api.of('sendChatAction')[0], { chat_id: '42', action: 'typing' })
    release()
    await until(() => api.sent().some((s) => s.text === 'Finished.'), 'the answer')
    await w.assistant.settle()
    const after = api.of('sendChatAction').length
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.equal(api.of('sendChatAction').length, after)
    // A turn that started in the dashboard shows no typing in Telegram.
    w.assistant.receive('from the dashboard')
    await w.assistant.settle()
    assert.equal(api.of('sendChatAction').length, after)
  } finally {
    await stop()
  }
})

// --- messages in ---

test('photos, files and voice notes come in as attachments, within the size limit', async () => {
  const { api, w, stop } = await connected(() => 'Got it.', { maxFileMB: 0.01 })
  try {
    api.files.small = { path: 'photos/file_1.jpg', bytes: new Uint8Array(900).fill(1) }
    api.files.large = { path: 'photos/file_2.jpg', bytes: new Uint8Array(9000).fill(2) }
    api.files.huge = { path: 'photos/file_3.jpg', bytes: new Uint8Array(50_000).fill(3) }
    api.files.doc = { path: 'documents/file_4.pdf', bytes: new Uint8Array(4000).fill(4) }
    api.files.movie = { path: 'documents/file_5.mkv', bytes: new Uint8Array(10) }
    api.files.voice = { path: 'voice/file_6.oga', bytes: new Uint8Array(3000).fill(6) }
    // Telegram understates this one: the download itself is far over the limit.
    api.files.liar = { path: 'documents/file_7.bin', bytes: new Uint8Array(40_000).fill(7), stated: 100 }

    // A photo arrives in several sizes. The largest that fits the limit is the one fetched.
    api.push(from(42, { caption: 'what is this?', photo: [{ file_id: 'small', file_size: 900 }, { file_id: 'large', file_size: 9000 }, { file_id: 'huge', file_size: 50_000 }] }))
    await until(() => api.sent().length === 1, 'the answer to the photo')
    assert.deepEqual(api.downloads, ['photos/file_2.jpg'])
    const first = w.engine.requests[0]!
    assert.match(first.prompt, /Sam says:\n\nwhat is this\?/)
    assert.equal(first.images?.length, 1)
    assert.equal(first.images![0]!.mimeType, 'image/jpeg')
    assert.deepEqual([...readFileSync(first.images![0]!.path)].slice(0, 3), [2, 2, 2])
    assert.equal(readFileSync(first.images![0]!.path).length, 9000)

    api.push(from(42, { document: { file_id: 'doc', file_name: '../../etc/report final.pdf', mime_type: 'application/pdf', file_size: 4000 } }))
    await until(() => api.sent().length === 2, 'the answer to the file')
    assert.match(userTexts(w)[1]!, /^\[file: report final\.pdf\]$/)
    const saved = /(\/\S*report final\.pdf)/.exec(w.engine.requests[1]!.prompt)?.[1]
    assert.ok(saved && saved.startsWith(w.paths.workspace) && existsSync(saved), 'the file is in the workspace, whatever its name asked for')

    // Over the limit by what Telegram says: never asked for. Over the limit in fact: the download is dropped.
    api.push(from(42, { caption: 'two big ones', document: { file_id: 'movie', file_name: 'film.mkv', file_size: 3_000_000_000 } }))
    await until(() => api.sent().length === 3, 'the answer to the big file')
    assert.match(userTexts(w)[2]!, /two big ones\n\n\[A file came with this message but was not fetched: it is 3000\.0 MB, over the limit of 0\.01 MB\.\]/)
    assert.equal(api.of('getFile').some((p) => p.file_id === 'movie'), false)
    api.push(from(42, { document: { file_id: 'liar', file_name: 'small.bin' } }))
    await until(() => api.sent().length === 4, 'the answer to the understated file')
    assert.match(userTexts(w)[3]!, /was not fetched: it is \d+\.\d+ MB, over the limit/)
    assert.equal(w.engine.requests[3]!.prompt.includes('small.bin'), false)

    // A voice note is a file with a label. Nothing pretends to know what was said.
    api.push(from(42, { voice: { file_id: 'voice', duration: 12, mime_type: 'audio/ogg', file_size: 3000 } }))
    await until(() => api.sent().length === 5, 'the answer to the voice note')
    assert.match(userTexts(w)[4]!, /^\[Voice note, 12 seconds, saved as the file voice-\d+\.ogg\. It has not been transcribed, so what was said is not known yet\.\]\n\n\[file: voice-\d+\.ogg\]$/)

    // Something that is none of those gets one plain line back, and no model call.
    const turns = w.engine.requests.length
    api.push(from(42, { sticker: { file_id: 's' } }))
    await until(() => api.sent().length === 6, 'the line about what can be read')
    assert.match(api.sent()[5]!.text, /I can read text, photos, files and voice notes here/)
    assert.equal(w.engine.requests.length, turns)
  } finally {
    await stop()
  }
})

// --- commands ---

test('the command menu is set on start, and slash commands are answered with no model call', async () => {
  const { api, w, stop } = await connected(() => 'the model')
  try {
    await until(() => api.of('setMyCommands').length === 1, 'the command menu')
    const menu = api.of('setMyCommands')[0]!.commands as { command: string; description: string }[]
    assert.ok(menu.some((c) => c.command === 'help') && menu.some((c) => c.command === 'status'))
    assert.ok(menu.every((c) => /^[a-z0-9_]{1,32}$/.test(c.command) && c.description.length >= 1 && c.description.length <= 256))

    api.push(said(42, '/help@NyxBot'))
    await until(() => api.sent().some((s) => /\/status/.test(s.text)), 'the help text')
    api.push(said(42, '/start'))
    await until(() => api.sent().some((s) => /This chat is connected to Nyx/.test(s.text)), 'the greeting')
    assert.equal(w.engine.requests.length, 0)
    assert.ok(api.sent().every((s) => s.chat_id === '42'))
  } finally {
    await stop()
  }
})

// --- cards ---

test('cards carry buttons, a press is answered on the card, and a reply answers a question', async () => {
  const { api, w, stop } = await connected(async ({ use, request }) => {
    if (/said yes/.test(request.prompt)) return 'Pushed.'
    if (/answered/.test(request.prompt)) return 'Thanks for the answer.'
    if (/ask me/.test(request.prompt)) {
      await use('ask_owner', { question: 'Which <branch> & why?' })
      return 'Asked.'
    }
    await use('bash', { command: 'git push origin main && echo "<done>"' })
    return 'Waiting.'
  })
  try {
    api.push(said(42, 'push it'))
    await until(() => api.sent().some((s) => s.reply_markup), 'the approval card')
    const card = api.sent().find((s) => s.reply_markup)!
    // A card is plain text: the command arrives exactly as it will run.
    assert.equal(card.parse_mode, undefined)
    assert.match(card.text, /^Needs your yes:\n\ngit push origin main && echo "<done>"\n\n/)
    assert.deepEqual(card.reply_markup.inline_keyboard[0].map((b: { text: string }) => b.text), ['Approve', 'No'])
    api.push({ update_id: ++updateId, callback_query: { id: 'cb9', data: card.reply_markup.inline_keyboard[0][0].callback_data, message: { chat: { id: 42 }, message_id: 101, text: card.text } } })
    await until(() => api.sent().some((s) => s.text === 'Pushed.'), 'the turn after the yes')
    assert.deepEqual(api.of('answerCallbackQuery'), [{ callback_query_id: 'cb9', text: 'Approved.' }])
    assert.deepEqual(api.of('editMessageText'), [{ chat_id: '42', message_id: 101, text: `${card.text}\n\n→ Approved.` }])

    api.push(said(42, 'ask me something'))
    await until(() => api.sent().some((s) => /^Question:/.test(s.text)), 'the question card')
    const question = api.calls.findLast((c) => c.method === 'sendMessage' && /^Question:/.test(c.params.text))!
    assert.equal(question.params.text, 'Question:\n\nWhich <branch> & why?\n\nReply to this message to answer.')
    const cardId = api.sent().findLastIndex((s) => /^Question:/.test(s.text)) + 101 // the stand-in numbers messages from 101
    api.push(from(42, { text: 'main, it is released from there', reply_to_message: { message_id: cardId } }))
    await until(() => w.assistant.store.all<{ answer: string }>("SELECT answer FROM questions WHERE status='answered'").length === 1, 'the answer to be recorded')
    assert.equal(w.assistant.store.get<{ answer: string }>('SELECT answer FROM questions')!.answer, 'main, it is released from there')
    // The reply was the answer, not a new message to the assistant.
    assert.equal(userTexts(w).includes('main, it is released from there'), false)
  } finally {
    await stop()
  }
})

// --- the loop ---

test('the loop waits longer after each failure, says so once, keeps its place, and never shows the token', async () => {
  const sleeps: number[] = []
  let failing = 5
  const { api, w, channel, stop } = await connected(() => 'ok', {}, sleeps)
  try {
    api.replies.getUpdates = () => {
      if (failing <= 0) return undefined
      failing--
      // Three ways to fail: fetch throws with the address in its text, Telegram asks for a wait, Telegram refuses.
      if (failing === 4 || failing === 3) return Object.assign(new TypeError(`fetch failed: https://api.telegram.org/bot${TOKEN}/getUpdates`), { cause: { code: 'ECONNRESET' } })
      if (failing === 2) return { ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } }
      return { ok: false, error_code: 502, description: `Bad Gateway while calling bot${TOKEN}` }
    }
    // The request that was already waiting brings the first message. The next five fail, then news comes again.
    api.push(said(42, 'first'))
    await until(() => sleeps.length === 5, 'five failed tries')
    api.push(said(42, 'second'))
    await until(() => api.sent().filter((s) => s.text === 'ok').length === 2, 'an answer after the outage')
    await w.assistant.settle()
    assert.deepEqual(sleeps, [1000, 2000, 7000, 8000, 16000])
    const activity = w.assistant.store.activity(200)
    assert.deepEqual(activity.filter((a) => a.kind === 'error').map((a) => a.text), ['Telegram getUpdates could not be reached (ECONNRESET). Trying again, with longer waits while it lasts.'])
    assert.equal(activity.filter((a) => /reachable again/.test(a.text)).length, 1)

    // A failure while sending is reported to whoever called, without the address.
    api.replies.sendMessage = () => new TypeError(`fetch failed: https://api.telegram.org/bot${TOKEN}/sendMessage`)
    const failed = await Promise.resolve(channel.message!({ id: 1, role: 'assistant', text: 'x', created: 0, event: null, channel: 'notify' }, true)).then(
      () => undefined,
      (e: Error) => e,
    )
    assert.equal(failed?.message, 'Telegram sendMessage could not be reached.')
    api.replies.sendMessage = () => ({ ok: false, error_code: 403, description: `Forbidden: bot${TOKEN} was blocked by the user` })
    await assert.rejects(Promise.resolve(channel.card!({ type: 'pitch', id: 1, title: 't', why: 'w', plan: 'p', effort: '', created: 0 })), /Telegram sendMessage failed: Forbidden: bot\[token\] was blocked by the user/)
    // "Too fast, wait 3 seconds" is honoured once, then the message goes.
    let refusals = 1
    api.replies.sendMessage = () => (refusals-- > 0 ? { ok: false, error_code: 429, description: 'Too Many Requests: retry after 3', parameters: { retry_after: 3 } } : undefined)
    await channel.message!({ id: 2, role: 'assistant', text: 'after the wait', created: 0, event: null, channel: 'notify' }, true)
    assert.equal(sleeps.at(-1), 3000)
    assert.equal(api.sent().filter((s) => s.text === 'after the wait').length, 2)
    delete api.replies.sendMessage
    assert.equal(everything(w).includes(TOKEN), false)
    assert.equal(everything(w).includes('TEST-secret'), false)

    // The place in Telegram's list of updates is kept, so a restart asks for news after the last one handled.
    const last = updateId
    assert.equal(w.assistant.store.kv('telegram:offset'), String(last + 1))
    await stop()
    const again = telegramChannel({ tokenEnv: ENV, chatId: '42' }, api.fetcher, 'telegram', { sleep: async () => {} })
    await again.start!(w.assistant)
    await until(() => api.polls.at(-1)?.offset === last + 1, 'the first request after the restart')
    assert.deepEqual(api.polls.at(-1), { offset: last + 1, timeout: 30, allowed_updates: ['message', 'callback_query'] })
    await again.stop!()
  } finally {
    await stop()
  }
})

test('without the token in the environment the channel does not start, and says which variable is missing', async () => {
  delete process.env.TEST_TELEGRAM_MISSING
  const w = world(() => 'ok')
  const channel = telegramChannel({ tokenEnv: 'TEST_TELEGRAM_MISSING', chatId: '42' }, async () => assert.fail('no request without a token'))
  assert.throws(() => channel.start!(w.assistant), /environment variable TEST_TELEGRAM_MISSING is not set/)
})
