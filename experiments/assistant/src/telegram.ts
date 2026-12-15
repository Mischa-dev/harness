// Telegram as a second way to reach the assistant: chat with it, get its notifications,
// and answer approval, question and idea cards with buttons. Only the configured chat is
// listened to. In config.json:
//   "channels": { "phone": { "kind": "telegram", "tokenEnv": "TELEGRAM_BOT_TOKEN", "chatId": "123456" } }
// Not yet run against the real Telegram API: the tests use a stand-in for it.

import type { Assistant, Card, Channel } from './assistant.ts'
import { registerChannelKind } from './registry.ts'
import type { MessageRow } from './store.ts'

type Update = {
  update_id: number
  message?: { chat: { id: number }; text?: string; reply_to_message?: { message_id: number } }
  callback_query?: { id: string; data?: string; message?: { chat: { id: number }; message_id: number } }
}
type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export function telegramChannel(config: { tokenEnv: string; chatId: string }, fetcher: Fetch = fetch as unknown as Fetch, name = 'telegram'): Channel {
  const token = process.env[config.tokenEnv]
  const stop = new AbortController()
  let assistant: Assistant

  /** The token is part of the address, so an error never repeats the address. */
  const call = async (method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<any> => {
    let response
    try {
      response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params), signal })
    } catch (e) {
      if (signal?.aborted) throw e
      throw Error(`Telegram ${method} could not be reached.`)
    }
    const data = (await response.json()) as { ok: boolean; result?: unknown; description?: string }
    if (!data.ok) throw Error(`Telegram ${method} failed: ${data.description ?? response.status}`)
    return data.result
  }
  /** Sends the text, in pieces when it is long. Returns the id of the last piece, which carries any buttons. */
  const send = async (text: string, buttons?: { text: string; callback_data: string }[][]): Promise<number | undefined> => {
    const chunks = text.match(/[\s\S]{1,4000}/g) ?? ['']
    let last: { message_id?: number } | undefined
    for (const [i, chunk] of chunks.entries())
      last = (await call('sendMessage', { chat_id: config.chatId, text: chunk, ...(buttons && i === chunks.length - 1 ? { reply_markup: { inline_keyboard: buttons } } : {}) })) as { message_id?: number } | undefined
    return last?.message_id
  }

  const handle = async (update: Update) => {
    const from = update.message?.chat.id ?? update.callback_query?.message?.chat.id
    if (String(from) !== String(config.chatId)) return // someone else's chat: not the owner
    if (update.message?.text) {
      // A reply to a question card is the answer to that question. Anything else is a message.
      const asked = update.message.reply_to_message && assistant.store.kv(`telegram:question:${update.message.reply_to_message.message_id}`)
      const result = asked ? assistant.answer(+asked, update.message.text) : undefined
      if (!result?.ok) assistant.receive(update.message.text, name)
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
      if (pressed.message) await call('editMessageReplyMarkup', { chat_id: config.chatId, message_id: pressed.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {})
    }
  }

  const poll = async () => {
    let offset = +(assistant.store.kv('telegram:offset') ?? 0)
    while (!stop.signal.aborted) {
      try {
        const updates = (await call('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] }, stop.signal)) as Update[]
        for (const update of updates) {
          offset = update.update_id + 1
          assistant.store.setKv('telegram:offset', String(offset)) // before handling, so a crash never replays a message
          await handle(update).catch((e) => assistant.store.log('error', e instanceof Error ? e.message : String(e)))
        }
      } catch (e) {
        if (stop.signal.aborted) return
        assistant.store.log('error', e instanceof Error ? e.message : String(e))
        await new Promise((r) => setTimeout(r, 5000).unref())
      }
    }
  }

  return {
    name,
    start(a) {
      assistant = a
      if (!token) throw Error(`Telegram is configured but the environment variable ${config.tokenEnv} is not set.`)
      void poll()
    },
    stop() {
      stop.abort()
    },
    // Unprompted messages always come here. Answers come here when the owner last wrote from here.
    async message(message: MessageRow, push: boolean) {
      if (message.role === 'user') return
      const last = assistant.store.get<{ channel: string | null }>("SELECT channel FROM messages WHERE role='user' ORDER BY id DESC LIMIT 1")
      if (push || last?.channel === name) await send(message.text)
    },
    async card(card: Card) {
      if (card.type === 'question') {
        const sent = await send(`Question:\n\n${card.question}${card.options.length ? '' : '\n\nReply to this message to answer.'}`, card.options.length ? card.options.map((option, i) => [{ text: option.slice(0, 60), callback_data: `q:${card.id}:${i}` }]) : undefined)
        if (sent !== undefined) assistant.store.setKv(`telegram:question:${sent}`, String(card.id))
      } else if (card.type === 'approval')
        await send(`Needs your yes:\n\n${card.summary}${card.detail ? `\n\n${card.detail.slice(0, 1500)}` : ''}\n\n${card.reason}${card.outside ? '\n\nIt read outside content earlier in this turn.' : ''}`, [
          [
            { text: 'Approve', callback_data: `a:${card.id}:approve` },
            ...(card.offerAlways ? [{ text: 'Always allow', callback_data: `a:${card.id}:always` }] : []),
            { text: 'No', callback_data: `a:${card.id}:decline` },
          ],
        ])
      else
        await send(`Idea: ${card.title}\n\n${card.why}\n\nPlan: ${card.plan}`, [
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
  const { tokenEnv, chatId } = settings as { tokenEnv?: unknown; chatId?: unknown }
  if (typeof tokenEnv !== 'string' || !tokenEnv) throw Error('a telegram channel needs "tokenEnv": the name of the environment variable that holds the bot token')
  if (typeof chatId !== 'string' && typeof chatId !== 'number') throw Error('a telegram channel needs "chatId": the chat to talk to')
  return telegramChannel({ tokenEnv, chatId: String(chatId) }, undefined, name)
})
