// Telegram as a second way to reach the assistant: chat with it, send it photos, files and
// voice notes, get its notifications, and answer approval, question and idea cards with buttons.
// Only the configured chats are listened to; everyone else is ignored without an answer.
// In config.json:
//   "channels": { "phone": { "kind": "telegram", "tokenEnv": "TELEGRAM_BOT_TOKEN", "chatId": "123456" } }
// docs/channels.md has every setting.
//
// How it is put together, top to bottom: splitMessage and telegramHtml turn the model's
// Markdown into pieces Telegram accepts; telegramChannel holds the Bot API calls, what happens
// to each incoming update, and the long-polling loop. To change how something looks in
// Telegram, edit telegramHtml or the card texts in card(). To handle another kind of incoming
// message, add it to attachments().
//
// The bot token is part of every address this file calls, so no error or log line here ever
// repeats an address: failures are reported by Telegram's own description or an error code.
// Not yet run against the real Telegram API: the tests use a stand-in for it.

import type { Assistant, Attachment, Card, Channel } from './assistant.ts'
import { commandFor, commandList, registerChannelKind } from './registry.ts'
import type { MessageRow } from './store.ts'

// --- text: from the model's Markdown to what Telegram shows ----------------------------------------

/**
 * Cut a long text into pieces of at most `limit` characters, at the best place there is: a
 * blank line, then a line break, then the end of a sentence, then a space. A piece that ends
 * inside a code block closes it, and the next piece opens it again.
 */
export function splitMessage(text: string, limit: number): string[] {
  const most = Math.max(limit, 200)
  const pieces: string[] = []
  let rest = text.trim()
  while (rest.length > most) {
    const window = rest.slice(0, most)
    const least = most * 0.3 // a cut earlier than this wastes most of the piece
    let at = window.lastIndexOf('\n\n')
    if (at < least) at = window.lastIndexOf('\n')
    if (at < least) at = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? ')) + 1
    if (at < least) at = window.lastIndexOf(' ')
    if (at < least) {
      at = most
      const last = rest.charCodeAt(at - 1)
      if (last >= 0xd800 && last <= 0xdbff) at-- // never between the two halves of one character
    }
    let piece = rest.slice(0, at).trimEnd()
    const tail = rest.slice(at)
    rest = tail.startsWith('\n') ? tail.replace(/^\n+/, '') : tail.replace(/^ +/, '')
    const fences = piece.match(/^[ \t]*```[\w+#.-]{0,20}/gm) ?? []
    if (fences.length % 2) {
      piece += '\n```'
      rest = `${fences.at(-1)!.trim()}\n${rest}`
    }
    pieces.push(piece)
  }
  if (rest) pieces.push(rest)
  return pieces
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Stands in for a finished piece of HTML while the rest of the text is still being worked on. */
const MARK = String.fromCharCode(0xe000)

/**
 * Markdown as the HTML Telegram understands: bold, italic, strike, code, links, quotes.
 * Everything else is escaped, so text from the model can never close a tag or open one.
 * Telegram refuses HTML with badly nested tags; the caller then sends the plain text.
 */
export function telegramHtml(markdown: string): string {
  const kept: string[] = []
  const keep = (html: string) => `${MARK}${kept.push(html) - 1}${MARK}`
  let text = markdown.split(MARK).join('')
  // Code comes out first, so nothing inside it is read as formatting.
  text = text.replace(/```([\w+#.-]*)[^\S\n]*\n([\s\S]*?)(?:```|$)/g, (_all, lang: string, body: string) => {
    const code = escapeHtml(body.replace(/\n[ \t]*$/, ''))
    return keep(lang ? `<pre><code class="language-${lang}">${code}</code></pre>` : `<pre>${code}</pre>`)
  })
  // A table keeps its columns only in fixed-width type.
  text = text.replace(/(?:^\|.*\|[^\S\n]*(?:\n|$)){2,}/gm, (table) => `${keep(`<pre>${escapeHtml(table.trimEnd())}</pre>`)}\n`)
  text = text.replace(/`([^`\n]+)`/g, (_all, code: string) => keep(`<code>${escapeHtml(code)}</code>`))
  text = escapeHtml(text)
  text = text.replace(/\[([^\]\n]+)\]\(([^()\s]+)\)/g, (all, label: string, url: string) => (/^(https?:\/\/|tg:\/\/|mailto:)/i.test(url) ? `${keep(`<a href="${url.replace(/"/g, '&quot;')}">`)}${label}${keep('</a>')}` : all))
  text = text.replace(/^(?:&gt; ?.*(?:\n|$))+/gm, (quote) => `<blockquote>${quote.trimEnd().replace(/^&gt; ?/gm, '')}</blockquote>\n`)
  text = text.replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, '──────────')
  text = text.replace(/^#{1,6}[ \t]+(.+?)[ \t]*#*$/gm, '<b>$1</b>')
  text = text.replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• ')
  // "__name__" is far more often a Python name than bold, so only stars make bold.
  text = text.replace(/\*\*\*(?!\s)([^*\n]+?)(?<!\s)\*\*\*/g, '<b><i>$1</i></b>').replace(/\*\*(?!\s)([^\n]+?)(?<!\s)\*\*/g, '<b>$1</b>')
  text = text.replace(/(?<![\w*])\*(?![\s*])([^*\n]+?)(?<![\s*])\*(?![\w*])/g, '<i>$1</i>').replace(/(?<![\w_])_(?![\s_])([^_\n]+?)(?<![\s_])_(?![\w_])/g, '<i>$1</i>')
  text = text.replace(/~~(?!\s)([^\n]+?)(?<!\s)~~/g, '<s>$1</s>')
  return text.replace(new RegExp(`${MARK}(\\d+)${MARK}`, 'g'), (_all, index: string) => kept[+index]!).trim()
}

// --- the Bot API -----------------------------------------------------------------------------------

type Media = { file_id: string; file_size?: number; file_name?: string; mime_type?: string; duration?: number }
type Message = {
  message_id: number
  chat: { id: number }
  text?: string
  caption?: string
  reply_to_message?: { message_id: number }
  photo?: Media[]
  document?: Media
  voice?: Media
  audio?: Media
  video?: Media
  video_note?: Media
  animation?: Media
}
type Update = {
  update_id: number
  message?: Message
  callback_query?: { id: string; data?: string; message?: { chat: { id: number }; message_id: number; text?: string } }
}
type Fetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer?(): Promise<ArrayBuffer>; body?: unknown }>

export type TelegramSettings = {
  tokenEnv: string
  /** The chat to talk to. Unprompted messages and cards go here. */
  chatId?: string
  /** More than one chat that may talk to it. The first is where unprompted messages and cards go. */
  chatIds?: string[]
  /** The largest file to fetch from a message, in megabytes. Telegram itself stops at 20. */
  maxFileMB?: number
  /** False switches the "typing…" sign off. */
  typing?: boolean
}
/** What tests replace: how the loop waits between tries, and how often "typing…" is renewed. */
export type TelegramOptions = { sleep?: (ms: number, signal: AbortSignal) => Promise<void>; typingMs?: number }

/** A refusal from Telegram, or no answer at all. The text is safe to log. */
class TelegramError extends Error {
  status?: number
  retryAfter?: number
  constructor(text: string, status?: number, retryAfter?: number) {
    super(text)
    this.status = status
    this.retryAfter = retryAfter
  }
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref()
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
  })

export function telegramChannel(config: TelegramSettings, fetcher: Fetch = fetch as unknown as Fetch, name = 'telegram', options: TelegramOptions = {}): Channel {
  const token = process.env[config.tokenEnv]
  const chats = [...(config.chatId !== undefined ? [String(config.chatId)] : []), ...(config.chatIds ?? []).map(String)]
  const home = chats[0]!
  const maxFile = Math.max(0, config.maxFileMB ?? 20) * 1_000_000
  const sleep = options.sleep ?? pause
  const stop = new AbortController()
  const typing = new Map<number, NodeJS.Timeout>()
  /** Messages from here that are waiting for their turn, by event, with the chat they came from. */
  const waiting = new Map<number, string>()
  let assistant: Assistant
  let unsubscribe: (() => void) | undefined

  /** Small state of this channel. A channel named anything but "telegram" keeps its own. */
  const key = (what: string) => (name === 'telegram' ? `telegram:${what}` : `telegram:${name}:${what}`)
  /** The token must never reach a log, an error or the activity list. */
  const scrub = (text: string) => (token ? text.split(token).join('[token]') : text)
  const log = (kind: string, text: string) => void assistant.store.log(kind, scrub(text))
  const reason = (e: unknown) => scrub(e instanceof TelegramError ? e.message : `Telegram: ${e instanceof Error ? e.message : String(e)}`)

  const call = async (method: string, params: Record<string, unknown>, seconds = 20, again = true): Promise<any> => {
    let response
    try {
      response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.any([stop.signal, AbortSignal.timeout(seconds * 1000)]),
      })
    } catch (e) {
      // What fetch throws names the address, and the address holds the token: only the error's code is kept.
      const code = (e as { cause?: { code?: unknown } } | null)?.cause?.code
      throw new TelegramError(stop.signal.aborted ? 'Telegram: stopped.' : `Telegram ${method} could not be reached${typeof code === 'string' ? ` (${code})` : ''}.`)
    }
    const data = (await response.json().catch(() => undefined)) as { ok?: boolean; result?: unknown; description?: string; error_code?: number; parameters?: { retry_after?: number } } | undefined
    if (!data?.ok) {
      const wait = data?.parameters?.retry_after
      // Telegram says "too fast, wait this long": a short wait is honoured once. The loop has its own waits.
      if (again && method !== 'getUpdates' && data?.error_code === 429 && wait && wait <= 30) {
        await sleep(wait * 1000, stop.signal)
        return call(method, params, seconds, false)
      }
      throw new TelegramError(scrub(`Telegram ${method} failed: ${data?.description ?? `HTTP ${response.status}`}`), data?.error_code ?? response.status, wait)
    }
    return data.result
  }

  /** One piece of text. Formatted when Telegram accepts the formatting, plain when it does not. */
  const sendPiece = async (chat: string, text: string, formatted: boolean, extra: Record<string, unknown>): Promise<{ message_id?: number } | undefined> => {
    const html = formatted ? telegramHtml(text) : ''
    if (html)
      try {
        return await call('sendMessage', { chat_id: chat, text: html, parse_mode: 'HTML', ...extra })
      } catch (e) {
        if (!(e instanceof TelegramError && e.status === 400)) throw e
      }
    return call('sendMessage', { chat_id: chat, text, ...extra })
  }
  /** Sends the text, in pieces when it is long. Returns the id of the last piece, which carries any buttons. */
  const send = async (chat: string, text: string, formatted: boolean, buttons?: { text: string; callback_data: string }[][]): Promise<number | undefined> => {
    const pieces = splitMessage(text, 4000)
    let last: { message_id?: number } | undefined
    for (const [i, piece] of pieces.entries()) last = await sendPiece(chat, piece, formatted, buttons && i === pieces.length - 1 ? { reply_markup: { inline_keyboard: buttons } } : {})
    return last?.message_id
  }

  // --- "typing…" while a turn that started here is running ---

  const stopTyping = (event: number) => {
    clearInterval(typing.get(event))
    typing.delete(event)
    waiting.delete(event)
  }
  const startTyping = (event: number, chat: string) => {
    if (config.typing === false || typing.has(event)) return
    const beat = () => {
      if (stop.signal.aborted || !assistant.working().some((w) => w.event === event)) return stopTyping(event)
      void call('sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {})
    }
    // Telegram drops the sign after five seconds, so it is renewed until the turn ends.
    const timer = setInterval(beat, options.typingMs ?? 4000)
    timer.unref()
    typing.set(event, timer)
    beat()
  }
  const expect = (event: number, chat: string) => {
    waiting.set(event, chat)
    if (waiting.size > 50) waiting.delete(waiting.keys().next().value!)
    if (assistant.working().some((w) => w.event === event)) startTyping(event, chat)
  }

  // --- what comes in ---

  const fetchFile = async (media: Media, fileName: string, mimeType: string): Promise<Attachment> => {
    const tooBig = (size: number) => new TelegramError(`it is ${(size / 1_000_000).toFixed(1)} MB, over the limit of ${maxFile / 1_000_000} MB`)
    if ((media.file_size ?? 0) > maxFile) throw tooBig(media.file_size!)
    const info = (await call('getFile', { file_id: media.file_id })) as { file_path?: string; file_size?: number }
    if ((info.file_size ?? 0) > maxFile) throw tooBig(info.file_size!)
    if (!info.file_path) throw new TelegramError('Telegram gave no path for it')
    let response
    try {
      response = await fetcher(`https://api.telegram.org/file/bot${token}/${info.file_path}`, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(120_000)]) })
    } catch {
      throw new TelegramError('the download could not be reached')
    }
    if (!response.ok) throw new TelegramError(`the download answered HTTP ${response.status}`)
    // The size Telegram states is not trusted: reading stops at the limit either way.
    const chunks: Uint8Array[] = []
    let size = 0
    const body = response.body as AsyncIterable<Uint8Array> | null | undefined
    if (body && typeof body === 'object' && Symbol.asyncIterator in body) {
      for await (const chunk of body) {
        size += chunk.length
        if (size > maxFile) throw tooBig(size)
        chunks.push(chunk)
      }
    } else if (response.arrayBuffer) {
      chunks.push(new Uint8Array(await response.arrayBuffer()))
      if (chunks[0]!.length > maxFile) throw tooBig(chunks[0]!.length)
    } else throw new TelegramError('the download could not be read')
    return { name: fileName, mimeType, data: Buffer.concat(chunks) }
  }

  /** The files that came with a message, and a line for the model about each thing it should know. */
  const attachments = async (message: Message): Promise<{ files: Attachment[]; notes: string[] }> => {
    const id = message.message_id
    // Telegram sends a photo in several sizes: the largest one that fits the limit is taken.
    const photo = message.photo?.filter((p) => (p.file_size ?? 0) <= maxFile).at(-1) ?? message.photo?.at(-1)
    const wanted: { what: string; media: Media; name: string; type: string; note?: string }[] = []
    if (photo) wanted.push({ what: 'photo', media: photo, name: `photo-${id}.jpg`, type: 'image/jpeg' })
    if (message.document) wanted.push({ what: 'file', media: message.document, name: message.document.file_name ?? `file-${id}`, type: message.document.mime_type ?? 'application/octet-stream' })
    if (message.voice)
      wanted.push({ what: 'voice note', media: message.voice, name: `voice-${id}.ogg`, type: message.voice.mime_type ?? 'audio/ogg', note: `[Voice note, ${message.voice.duration ?? '?'} seconds, saved as the file voice-${id}.ogg. It has not been transcribed, so what was said is not known yet.]` })
    if (message.audio) wanted.push({ what: 'audio file', media: message.audio, name: message.audio.file_name ?? `audio-${id}.mp3`, type: message.audio.mime_type ?? 'audio/mpeg' })
    const video = message.video ?? message.animation ?? message.video_note
    if (video) wanted.push({ what: 'video', media: video, name: video.file_name ?? `video-${id}.mp4`, type: video.mime_type ?? 'video/mp4' })
    const files: Attachment[] = []
    const notes: string[] = []
    for (const item of wanted) {
      try {
        files.push(await fetchFile(item.media, item.name, item.type))
        if (item.note) notes.push(item.note)
      } catch (e) {
        if (stop.signal.aborted) throw e
        notes.push(`[A ${item.what} came with this message but was not fetched: ${reason(e).replace(/^Telegram:? /, '')}.]`)
      }
    }
    return { files, notes }
  }

  /** Someone who is not the owner wrote or pressed something. No answer, no model call: only a count. */
  const ignore = () => {
    const count = +(assistant.store.kv(key('ignored')) ?? 0) + 1
    assistant.store.setKv(key('ignored'), String(count))
    // One line at 1, 10, 100 and so on, so a stranger cannot fill the activity list.
    if (/^10*$/.test(String(count))) log('channel', `Telegram "${name}": ${count} message${count === 1 ? '' : 's'} from chats that are not yours ${count === 1 ? 'has' : 'have'} been ignored so far.`)
  }

  const handle = async (update: Update) => {
    const from = update.message?.chat.id ?? update.callback_query?.message?.chat.id
    const chat = String(from)
    if (from === undefined || !chats.includes(chat)) return ignore()

    const message = update.message
    if (message) {
      assistant.store.setKv(key('chat'), chat)
      const { files, notes } = await attachments(message)
      const said = message.text ?? message.caption ?? ''
      const text = [said, ...notes].filter(Boolean).join('\n\n')
      if (!text && !files.length) await send(chat, 'I can read text, photos, files and voice notes here. That message was none of those.', false)
      else if (/^\/start(@\w+)?$/.test(said.trim()) && !commandFor('start')) await send(chat, `This chat is connected to ${assistant.config.name}. Write here as you would in the dashboard. Type / to see the commands.`, false)
      else {
        // A reply to a question card is the answer to that question. Anything else is a message.
        const asked = message.reply_to_message && said && assistant.store.kv(key(`question:${message.reply_to_message.message_id}`))
        const result = asked ? assistant.answer(+asked, said) : undefined
        if (!result?.ok) {
          const received = assistant.receive(text, name, files)
          if (received.event !== null) expect(received.event, chat)
        }
      }
    }

    const pressed = update.callback_query
    if (pressed?.data) {
      const [kind, id, answer] = pressed.data.split(':')
      const question = kind === 'q' ? assistant.cards().find((c) => c.type === 'question' && c.id === +id!) : undefined
      const result =
        kind === 'a' && (answer === 'approve' || answer === 'always' || answer === 'decline')
          ? assistant.decide(+id!, answer)
          : kind === 'p' && (answer === 'do' || answer === 'later' || answer === 'no' || answer === 'less')
            ? assistant.judge(+id!, answer)
            : question?.type === 'question' && question.options[+answer!] !== undefined
              ? assistant.answer(question.id, question.options[+answer!]!)
              : { ok: false, text: kind === 'q' ? 'That question is already answered.' : 'Unknown button.' }
      await call('answerCallbackQuery', { callback_query_id: pressed.id, text: result.text })
      // The card loses its buttons, and says what was decided when its text is at hand.
      const card = pressed.message
      if (card?.text && result.ok) await call('editMessageText', { chat_id: chat, message_id: card.message_id, text: `${card.text}\n\n→ ${result.text}` }).catch(() => {})
      else if (card) await call('editMessageReplyMarkup', { chat_id: chat, message_id: card.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {})
    }
  }

  // --- the loop: ask Telegram for news, wait longer after each failure ---

  const poll = async () => {
    let offset = +(assistant.store.kv(key('offset')) ?? 0)
    let failures = 0
    while (!stop.signal.aborted) {
      try {
        // Telegram holds the request open for up to 30 seconds when there is no news.
        const updates = (await call('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] }, 45)) as Update[]
        if (failures) log('channel', `Telegram "${name}" is reachable again.`)
        failures = 0
        for (const update of updates) {
          offset = update.update_id + 1
          assistant.store.setKv(key('offset'), String(offset)) // before handling, so a crash never replays a message
          await handle(update).catch((e) => stop.signal.aborted || log('error', reason(e)))
        }
      } catch (e) {
        if (stop.signal.aborted) return
        failures++
        // One line when it breaks and one when it is back, not one for every try in between.
        if (failures === 1) log('error', `${reason(e)} Trying again, with longer waits while it lasts.`)
        const asked = e instanceof TelegramError && e.retryAfter ? e.retryAfter * 1000 : 0
        await sleep(Math.max(asked, Math.min(60_000, 1000 * 2 ** Math.min(failures - 1, 6))), stop.signal)
      }
    }
  }

  return {
    name,
    start(a) {
      assistant = a
      if (!token) throw Error(`Telegram is configured but the environment variable ${config.tokenEnv} is not set.`)
      // The "/" menu in Telegram. Its names allow only lowercase letters, digits and "_".
      const commands = commandList()
        .filter((c) => /^[a-z0-9_]{1,32}$/.test(c.name))
        .slice(0, 100)
        .map((c) => ({ command: c.name, description: c.description.slice(0, 256) || c.name }))
      if (commands.length) void call('setMyCommands', { commands }).catch((e) => stop.signal.aborted || log('error', reason(e)))
      unsubscribe = assistant.subscribe((live) => {
        if (live.type !== 'working') return
        const chat = waiting.get(live.event)
        if (live.on && chat) startTyping(live.event, chat)
        else if (!live.on) stopTyping(live.event)
      })
      void poll()
    },
    stop() {
      stop.abort()
      unsubscribe?.()
      for (const event of [...typing.keys()]) stopTyping(event)
    },
    // Unprompted messages go to the first chat. Answers go back to the chat the owner last wrote from, when that was here.
    async message(message: MessageRow, push: boolean) {
      if (message.role === 'user') return
      if (push) return void (await send(home, message.text, true))
      const last = assistant.store.get<{ channel: string | null }>("SELECT channel FROM messages WHERE role='user' ORDER BY id DESC LIMIT 1")
      if (last?.channel !== name) return
      const chat = assistant.store.kv(key('chat'))
      await send(chat && chats.includes(chat) ? chat : home, message.text, true)
    },
    // Cards are sent as plain text: a command or a diff must arrive exactly as it is.
    async card(card: Card) {
      if (card.type === 'question') {
        const sent = await send(home, `Question:\n\n${card.question}${card.options.length ? '' : '\n\nReply to this message to answer.'}`, false, card.options.length ? card.options.map((option, i) => [{ text: option.slice(0, 60), callback_data: `q:${card.id}:${i}` }]) : undefined)
        if (sent !== undefined) assistant.store.setKv(key(`question:${sent}`), String(card.id))
      } else if (card.type === 'approval')
        await send(home, `Needs your yes:\n\n${card.summary}${card.detail ? `\n\n${card.detail.slice(0, 1500)}` : ''}\n\n${card.reason}${card.outside ? '\n\nIt read outside content earlier in this turn.' : ''}`, false, [
          [
            { text: 'Approve', callback_data: `a:${card.id}:approve` },
            ...(card.offerAlways ? [{ text: 'Always allow', callback_data: `a:${card.id}:always` }] : []),
            { text: 'No', callback_data: `a:${card.id}:decline` },
          ],
        ])
      else
        await send(home, `Idea: ${card.title}\n\n${card.why}\n\nPlan: ${card.plan}`, false, [
          [
            { text: 'Do it', callback_data: `p:${card.id}:do` },
            { text: 'Later', callback_data: `p:${card.id}:later` },
          ],
          [
            { text: 'No', callback_data: `p:${card.id}:no` },
            { text: 'Less like this', callback_data: `p:${card.id}:less` },
          ],
        ])
    },
  }
}

registerChannelKind('telegram', (settings, name) => {
  const { tokenEnv, chatId, chatIds, maxFileMB, typing } = settings as { tokenEnv?: unknown; chatId?: unknown; chatIds?: unknown; maxFileMB?: unknown; typing?: unknown }
  const id = (value: unknown) => typeof value === 'string' || typeof value === 'number'
  if (typeof tokenEnv !== 'string' || !tokenEnv) throw Error('a telegram channel needs "tokenEnv": the name of the environment variable that holds the bot token')
  if (chatIds !== undefined && !(Array.isArray(chatIds) && chatIds.every(id))) throw Error('"chatIds" of a telegram channel is a list of chat ids')
  if (chatId !== undefined && !id(chatId)) throw Error('"chatId" of a telegram channel is one chat id')
  if (chatId === undefined && !(chatIds as unknown[] | undefined)?.length) throw Error('a telegram channel needs "chatId": the chat to talk to')
  if (maxFileMB !== undefined && !(typeof maxFileMB === 'number' && maxFileMB >= 0)) throw Error('"maxFileMB" of a telegram channel is a number of megabytes')
  return telegramChannel({ tokenEnv, ...(chatId !== undefined ? { chatId: String(chatId) } : {}), chatIds: ((chatIds as unknown[] | undefined) ?? []).map(String), maxFileMB: maxFileMB as number | undefined, typing: typing !== false }, undefined, name)
})
