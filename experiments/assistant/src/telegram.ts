// Telegram as a second way to reach the assistant: chat with it, get its notifications,
// and answer approval and idea cards with buttons. Only the configured chat is listened to.
// Not yet run against the real Telegram API: the tests use a stand-in for it.

import type { Assistant, Card, Channel } from './assistant.ts'
import type { MessageRow } from './store.ts'

type Update = {
  update_id: number
  message?: { chat: { id: number }; text?: string }
  callback_query?: { id: string; data?: string; message?: { chat: { id: number }; message_id: number } }
}
type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export function telegramChannel(config: { tokenEnv: string; chatId: string }, fetcher: Fetch = fetch as unknown as Fetch): Channel {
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
  const send = async (text: string, buttons?: { text: string; callback_data: string }[][]) => {
    const chunks = text.match(/[\s\S]{1,4000}/g) ?? ['']
    for (const [i, chunk] of chunks.entries())
      await call('sendMessage', { chat_id: config.chatId, text: chunk, ...(buttons && i === chunks.length - 1 ? { reply_markup: { inline_keyboard: buttons } } : {}) })
  }

  const handle = async (update: Update) => {
    const from = update.message?.chat.id ?? update.callback_query?.message?.chat.id
    if (String(from) !== String(config.chatId)) return // someone else's chat: not the owner
    if (update.message?.text) assistant.receive(update.message.text, 'telegram')
    const pressed = update.callback_query
    if (pressed?.data) {
      const [kind, id, answer] = pressed.data.split(':')
      const result =
        kind === 'a' && (answer === 'approve' || answer === 'always' || answer === 'decline')
          ? assistant.decide(+id!, answer)
          : kind === 'p' && (answer === 'do' || answer === 'later' || answer === 'no' || answer === 'less')
            ? assistant.judge(+id!, answer)
            : { ok: false, text: 'Unknown button.' }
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
    name: 'telegram',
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
      if (push || last?.channel === 'telegram') await send(message.text)
    },
    async card(card: Card) {
      if (card.type === 'approval')
        await send(`Needs your yes:\n\n${card.summary}\n\n${card.reason}${card.outside ? '\n\nIt read outside content earlier in this turn.' : ''}`, [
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
