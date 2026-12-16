// The assistant's chat in Agent Workspace: its owner talks to it in a direct message there,
// the way they would with a person, and it answers as a Workspace agent. This is a channel
// (kind "workspace" in config.channels), like Telegram: a message comes in, it is handed to
// the assistant with assistant.take, and what the turn says goes back to the same place.
//
// How Workspace and the assistant meet (docs/workspace.md has the setup):
//   - The assistant is a Workspace agent account of the "custom runner" kind. Its bearer token
//     is in the key named by settings.workspace.tokenEnv (AGENT_WORKSPACE_TOKEN by default).
//   - It hears reply requests on Workspace's event stream (falling back to long-polling), so
//     it needs no public address. The vendored runner SDK does the claiming and the retries.
//   - Only settings.workspace.owners may talk to it. Anyone else's request is released with a
//     sentence that says so; with no owners set, the sentence names the asker's account id so
//     it can be added.
//
// What goes where:
//   - A message that starts a turn: progress lines while it works (the tools it calls), every
//     message the turn writes but the last as an interim message, the last as the answer.
//   - A message sent while a turn is running joins that turn (a follow-up) and is passed.
//   - Stop in Workspace stops the turn.
//   - A message the assistant writes on its own (a routine, a finished mission, a reminder)
//     goes to the owner's direct message: the last one they wrote from, or
//     channels.<name>.conversation when set.
//   - Other Workspace events (a task assigned, a failing check, a comment that mentions it)
//     wake it in the background when their type is in channels.<name>.wake. Events carry ids
//     only, never text, so this filter costs nothing: no model call happens for an event it
//     drops. Those that pass are gathered for wakeSeconds and handed over as one wake, which
//     the triage model may still decide needs no turn (prompts/workspace-event.md).
//     Which events reach the assistant at all is the agent's subscription in Workspace.
//   - An idea (a pitch) becomes a Workspace opportunity in settings.workspace.space (the owner's
//     personal space), private to the owner, at stage "suggested". The owner's feedback on it
//     (interest, timing, execution, permission) comes back as opportunity.responded and is
//     turned into the assistant's own verdict. Something the owner teaches it ("I wish you had
//     suggested this", opportunity.taught) and an opportunity whose wait is over
//     (opportunity.due) each wake a turn. Without a space, an idea is a request like any card.
//   - knowledge.changed (the owner corrected or forgot a note) reads the notes again.
//   - A card (an approval, a question, an idea, a part's card) becomes a Workspace request
//     in that conversation, with the card's choices as options. The answer comes back as a
//     request.answered event and is handed to the assistant like a press on the dashboard.
//
// Everything that talks to Workspace goes through a Wire, so tests pass a fake one.

import { join } from 'node:path'
import { fill, readPrompt } from '../home.ts'
import { promptValues } from '../prompt.ts'
import type { Assistant, Card, Channel, Live, PartCard } from '../assistant.ts'
import { provide, registerChannelKind, registerWake, settingsOf } from '../registry.ts'
import type { MessageRow } from '../store.ts'
import { Runner, type RequestContext, type WorkspaceEvent } from '../vendor/aw-runner/index.ts'
import { workspaceClient, workspaceLink, type WorkspaceClient } from '../workspace/client.ts'
import { refreshKnowledge } from './workspace-knowledge.ts'

provide('workspace.client', workspaceClient)

/** What the channel needs from Workspace. */
export type Wire = {
  /** Hear requests and events until the signal aborts. */
  connect(signal: AbortSignal, onRequest: (ask: RequestContext) => Promise<void>, onEvent: (event: WorkspaceEvent) => void): Promise<void>
  call: WorkspaceClient['callTool']
}

export type ChatSettings = {
  /** The owner's direct message for things the assistant says on its own. Default: where they last wrote from. */
  conversation?: string
  /** How often a progress line may be sent, in seconds. */
  progressSeconds: number
  /** Event types that wake the assistant; "family.*" takes a whole family. */
  wake: string[]
  /** How long events are gathered before they wake it, in seconds. */
  wakeSeconds: number
}

/** The events that wake the assistant unless the settings say otherwise. Messages are not here: a message to the agent comes as a reply request. */
export const DEFAULT_WAKE = [
  'task.assigned',
  'task.delegated',
  'task.commented',
  'comment.mentioned',
  'page.commented',
  'pull_request.checks_failed',
  'pull_request.merged',
  'run.finished',
  'agent_run.terminal',
  'workflow_run.completed',
  'request.raised',
  'reminder.due',
  'schedule.due',
]

export const wakes = (patterns: string[], type: string) => patterns.some((p) => p === type || p === '*' || (p.endsWith('.*') && type.startsWith(p.slice(0, -1))))

/** One event as the model sees it: kind, time, who, and ids. Never more than the event carries. */
export function eventLine(event: WorkspaceEvent): string {
  const e = event as WorkspaceEvent & { timestamp?: string; actor?: { accountId?: string; kind?: string }; data?: Record<string, unknown> }
  const ids = Object.entries(e.data ?? {})
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || (v && typeof v === 'object' && 'kind' in v && 'id' in v))
    .map(([k, v]) => (v && typeof v === 'object' ? `${k}=${String((v as { kind: unknown }).kind)}:${String((v as { id: unknown }).id)}` : `${k}=${String(v)}`))
    .join(' ')
    .slice(0, 400)
  return `- ${e.type} at ${e.timestamp ?? '?'} by ${e.actor?.kind ?? 'someone'} ${e.actor?.accountId ?? ''}: ${ids}`.replace(/\s+/g, ' ').trim()
}

type WakeBody = { channel: string; events: string[] }

registerWake('workspace-event', (a, _event, body: WakeBody) => {
  const values = Object.assign(promptValues(a.config, a.paths), { count: String(body.events.length), events: body.events.join('\n') })
  return { prompt: fill(readPrompt(a.paths, 'workspace-event.md'), values), unasked: true, triage: true }
})

const HOME_KEY = (name: string) => `workspace-chat:${name}:home`
const CARDS_KEY = (name: string) => `workspace-chat:${name}:cards`
const WORKING_TIMEOUT_MS = 30_000

/** A card as it was asked in Workspace, so an answer finds its way back. */
type Asked = { request: string; card: { type: Card['type'] | 'part'; id: string; part?: string } }

/** One request whose turn is running here. */
type Open = { ask: RequestContext; said: string[]; lastProgress: number; done: (value: void) => void }

export function workspaceChat(name: string, settings: ChatSettings, makeWire?: (assistant: Assistant) => Wire): Channel {
  let assistant: Assistant | null = null
  let wire: Wire | null = null
  let stopper: AbortController | null = null
  let unsubscribe: (() => void) | null = null
  /** Turns started from Workspace, by the assistant's event id. */
  const open = new Map<number, Open>()
  /** Commands answered with no turn: the next note on this channel answers the oldest. */
  const commands: Open[] = []

  const owners = () => (assistant ? (settingsOf<{ owners?: string[] }>(assistant.config, 'workspace').owners ?? []) : [])
  const home = () => settings.conversation || assistant?.store.kv(HOME_KEY(name))
  const askedCards = (): Asked[] => JSON.parse(assistant?.store.kv(CARDS_KEY(name)) ?? '[]') as Asked[]
  const keepCards = (list: Asked[]) => assistant?.store.setKv(CARDS_KEY(name), JSON.stringify(list.slice(-200)))
  const log = (text: string) => assistant?.store.log('error', `Workspace chat "${name}": ${text}`)

  /** Who wrote the message that asked: the account id, from the conversation the claim returned. */
  function askerOf(ask: RequestContext): string | null {
    const recent = ask.claim.recentMessages ?? []
    const message = recent.find((m) => m.id === ask.request.messageId) ?? recent.at(-1)
    return message?.authorId ?? null
  }

  async function finish(entry: Open) {
    const { ask, said } = entry
    try {
      if (ask.signal.aborted) return
      const last = said.pop()
      for (const text of said) await ask.interim(text)
      if (last) await ask.reply(last)
      else if (ask.request.required) await ask.reply('Done.')
      else await ask.pass()
    } catch (e) {
      log(e instanceof Error ? e.message : String(e))
    } finally {
      entry.done()
    }
  }

  async function onRequest(ask: RequestContext): Promise<void> {
    if (!assistant) return
    const who = askerOf(ask)
    const allowed = owners()
    if (!who || !allowed.includes(who)) {
      await ask.release(allowed.length ? 'This assistant only works for its owner.' : `This assistant has no owner yet. Add ${who ?? 'your account id'} to settings.workspace.owners.`)
      return
    }
    // A direct message from the owner is where things said on their own go next.
    if (['dm', 'direct'].includes(ask.request.conversationKind) && !settings.conversation) assistant.store.setKv(HOME_KEY(name), ask.request.replyConversationId)
    ask.onFollowup((followup) => void onFollowup(followup))
    await run(ask)
  }

  /** Hands one message to the assistant and waits until its turn is over. */
  async function run(ask: RequestContext): Promise<void> {
    const a = assistant!
    let entry!: Open
    const finished = new Promise<void>((done) => (entry = { ask, said: [], lastProgress: 0, done }))
    const received = await a.take(ask.prompt, name, [])
    if (received.how === 'command' || received.event === null) {
      commands.push(entry)
      // A command that says nothing still closes its request.
      setTimeout(() => {
        const at = commands.indexOf(entry)
        if (at >= 0) void finish(commands.splice(at, 1)[0]!)
      }, WORKING_TIMEOUT_MS).unref?.()
    } else if (received.how === 'steered') {
      // It joined a turn already running; that turn answers.
      await (ask.request.required ? ask.reply('Added to what I am working on.') : ask.pass())
      return
    } else {
      open.set(received.event, entry)
      ask.signal.addEventListener('abort', () => {
        open.delete(received.event!)
        const lane = a.working().find((w) => w.event === received.event)?.lane
        if (lane) a.cancel(lane)
        entry.done()
      }, { once: true })
    }
    await finished
  }

  async function onFollowup(followup: RequestContext): Promise<void> {
    const received = await assistant!.take(followup.prompt, name, [])
    if (received.how === 'steered' || received.how === 'command') {
      if (received.how === 'command') {
        let entry!: Open
        const finished = new Promise<void>((done) => (entry = { ask: followup, said: [], lastProgress: 0, done }))
        commands.push(entry)
        await finished
      } else await followup.pass()
      return
    }
    // The running turn had ended: the follow-up started a turn of its own.
    let entry!: Open
    const finished = new Promise<void>((done) => (entry = { ask: followup, said: [], lastProgress: 0, done }))
    open.set(received.event!, entry)
    await finished
  }

  function onLive(live: Live) {
    if (live.type === 'tool') {
      const entry = open.get(live.event)
      if (!entry) return
      const now = assistant!.clock.now()
      if (now - entry.lastProgress < settings.progressSeconds * 1000) return
      entry.lastProgress = now
      entry.ask.progress(live.text.slice(0, 200)).catch(() => {})
    } else if (live.type === 'working' && !live.on) {
      const entry = open.get(live.event)
      if (!entry) return
      open.delete(live.event)
      // The turn's last message is posted as it ends; let it arrive first.
      setTimeout(() => void finish(entry), 50)
    }
  }

  /** Events that passed the filter, waiting to wake the assistant together. */
  let gathered: string[] = []
  const seen = new Set<string>()
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  function flush() {
    flushTimer = null
    if (!gathered.length || !assistant) return
    const events = gathered.slice(0, 50)
    gathered = []
    assistant.enqueue('workspace-event', 'background', { channel: name, events } satisfies WakeBody)
  }
  function gather(event: WorkspaceEvent) {
    if (event.id && seen.has(event.id)) return
    if (event.id) seen.add(event.id)
    if (seen.size > 2000) seen.clear()
    gathered.push(eventLine(event))
    flushTimer ??= setTimeout(flush, settings.wakeSeconds * 1000)
  }

  async function sendHome(text: string) {
    const conversation = home()
    if (!conversation || !wire) return
    await wire.call('message_send', { conversationId: conversation, text })
  }

  function optionsOf(card: Card | PartCard): { id: string; label: string; style?: string }[] {
    if (card.type === 'approval')
      return [
        { id: 'approve', label: 'Yes', style: 'approve' },
        { id: 'decline', label: 'No', style: 'deny' },
        ...(card.offerAlways ? [{ id: 'always', label: 'Yes, and always for this' }] : []),
      ]
    if (card.type === 'question') return card.options.slice(0, 8).map((label, i) => ({ id: String(i), label: label.slice(0, 200) }))
    if (card.type === 'pitch')
      return [
        { id: 'do', label: 'Do it', style: 'approve' },
        { id: 'later', label: 'Later' },
        { id: 'no', label: 'No', style: 'deny' },
        { id: 'less', label: 'Fewer like this' },
      ]
    return card.actions.slice(0, 8).map((a) => ({ id: a.id, label: a.label.slice(0, 200) }))
  }

  function wordsOf(card: Card | PartCard): { title: string; detail: string; kind: string; text: boolean } {
    if (card.type === 'approval') return { title: card.summary, detail: [card.reason, card.detail].filter(Boolean).join('\n\n'), kind: 'approval', text: false }
    if (card.type === 'question') return { title: card.question, detail: '', kind: 'question', text: true }
    if (card.type === 'pitch') return { title: card.title, detail: [card.why, card.plan, card.effort && `Effort: ${card.effort}`].filter(Boolean).join('\n\n'), kind: 'proposal', text: true }
    return { title: card.title, detail: [card.text, card.detail].filter(Boolean).join('\n\n'), kind: 'question', text: false }
  }

  const space = () => (assistant ? settingsOf<{ space?: string }>(assistant.config, 'workspace').space : undefined)
  const OPP_KEY = `workspace-chat:${name}:opportunities`
  const opportunities = (): { opportunity: string; pitch: number }[] => JSON.parse(assistant?.store.kv(OPP_KEY) ?? '[]')
  const keepOpportunities = (list: { opportunity: string; pitch: number }[]) => assistant?.store.setKv(OPP_KEY, JSON.stringify(list.slice(-500)))

  /** An idea as a Workspace opportunity, private to the owner. */
  async function recordPitch(card: Extract<Card, { type: 'pitch' }>, spaceId: string) {
    const result = (await wire!.call('opportunity_record', {
      spaceId,
      title: card.title.slice(0, 300),
      why: card.why.slice(0, 2000),
      detail: [card.plan && `Plan: ${card.plan}`, card.effort && `Effort: ${card.effort}`].filter(Boolean).join('\n\n').slice(0, 8000),
      stage: 'suggested',
      holder: 'me',
      forAccount: owners()[0],
      private: true,
      data: { pitch: card.id, outside: card.outside },
      clientRequestId: `assistant-pitch-${card.id}`,
    })) as { id?: string; opportunity?: { id?: string } }
    const id = result?.id ?? result?.opportunity?.id
    if (id) keepOpportunities([...opportunities(), { opportunity: id, pitch: card.id }])
  }

  type Feedback = { interest?: string; timing?: string; execution?: string; permission?: string; note?: string; by?: string; accountId?: string }
  /** The owner's four-part feedback, as the one verdict the assistant keeps. */
  function verdictOf(f: Feedback): 'do' | 'later' | 'no' | 'less' | null {
    if (f.interest === 'no') return f.permission === 'never' ? 'less' : 'no'
    if (f.timing === 'too_early') return 'later'
    if (f.interest === 'yes' || f.permission === 'just_do') return 'do'
    if (f.interest === 'maybe') return 'later'
    return null
  }

  async function onResponded(event: WorkspaceEvent) {
    const opportunityId = (event.data as { opportunityId?: string } | undefined)?.opportunityId
    const mapped = opportunityId && opportunities().find((o) => o.opportunity === opportunityId)
    if (!mapped || !wire || !assistant) return
    const got = (await wire.call('opportunity_get', { opportunityId })) as { feedback?: Feedback[]; opportunity?: { feedback?: Feedback[] } }
    const all = got?.feedback ?? got?.opportunity?.feedback ?? []
    const latest = [...all].reverse().find((f) => !f.accountId || owners().includes(f.accountId))
    if (!latest) return
    const verdict = verdictOf(latest)
    const note = [latest.note, latest.execution && `execution ${latest.execution}`, latest.permission && `permission ${latest.permission}`, latest.timing && `timing ${latest.timing}`].filter(Boolean).join('; ')
    if (verdict) {
      const result = assistant.judge(mapped.pitch, verdict, note, name)
      if (result.ok) keepOpportunities(opportunities().filter((o) => o !== mapped))
    }
  }

  /** The owner taught it something, or a wait is over: one turn reads the opportunity and decides. */
  async function onOpportunity(event: WorkspaceEvent) {
    if (!assistant) return
    const opportunityId = (event.data as { opportunityId?: string } | undefined)?.opportunityId
    if (!opportunityId) return
    gather(event)
  }

  async function askCard(card: Card | PartCard) {
    if (card.type === 'pitch' && space() && wire) return recordPitch(card, space()!)
    const conversation = home()
    if (!conversation || !wire) return
    const words = wordsOf(card)
    const result = (await wire.call('request_create', {
      kind: words.kind,
      title: words.title.slice(0, 2000),
      ...(words.detail ? { detail: words.detail.slice(0, 8000) } : {}),
      options: optionsOf(card),
      allowText: words.text,
      audience: { accounts: owners().slice(0, 20) },
      conversationId: conversation,
      clientRequestId: `assistant-card-${card.type}-${card.type === 'part' ? `${card.part}-${card.id}` : card.id}`,
    })) as { id?: string }
    if (!result?.id) return
    keepCards([...askedCards(), { request: result.id, card: { type: card.type, id: String(card.id), ...(card.type === 'part' ? { part: card.part } : {}) } }])
  }

  async function onAnswered(event: WorkspaceEvent) {
    const data = (event.data ?? {}) as { requestId?: string; thing?: { id?: string } }
    const requestId = data.requestId ?? data.thing?.id
    if (!requestId || !wire || !assistant) return
    const list = askedCards()
    const asked = list.find((c) => c.request === requestId)
    if (!asked) return
    keepCards(list.filter((c) => c !== asked))
    const request = (await wire.call('request_get', { requestId })) as { request?: { answer?: { optionId?: string; label?: string; text?: string }; answeredBy?: string } }
    const answer = request?.request?.answer
    if (!answer) return
    if (request.request?.answeredBy && !owners().includes(request.request.answeredBy)) return
    const choice = answer.optionId ?? ''
    const note = answer.text ?? ''
    const { card } = asked
    let result: { ok: boolean; text: string } | null = null
    if (card.type === 'approval' && ['approve', 'decline', 'always'].includes(choice)) result = assistant.decide(+card.id, choice as 'approve', note, name)
    else if (card.type === 'pitch' && ['do', 'later', 'no', 'less'].includes(choice)) result = assistant.judge(+card.id, choice as 'do', note, name)
    else if (card.type === 'question') result = assistant.answer(+card.id, answer.label ?? note, name)
    else if (card.type === 'part' && card.part) result = await assistant.act(card.part, card.id, choice, note)
    if (result && !result.ok) await sendHome(result.text)
  }

  return {
    name,
    async start(a) {
      assistant = a
      wire = makeWire ? makeWire(a) : defaultWire(a, name)
      stopper = new AbortController()
      unsubscribe = a.subscribe(onLive)
      const signal = stopper.signal
      void wire
        .connect(
          signal,
          (ask) => onRequest(ask),
          (event) => {
            const failed = (e: unknown) => log(e instanceof Error ? e.message : String(e))
            if (event.type === 'request.answered') void onAnswered(event).catch(failed)
            else if (event.type === 'knowledge.changed') void refreshKnowledge(a)
            else if (event.type === 'opportunity.responded') void onResponded(event).catch(failed)
            else if (event.type === 'opportunity.taught' || event.type === 'opportunity.due') void onOpportunity(event).catch(failed)
            else if (!event.type.startsWith('reply.') && wakes(settings.wake, event.type)) gather(event)
          },
        )
        .catch((e) => {
          if (!signal.aborted) log(e instanceof Error ? e.message : String(e))
        })
    },
    stop() {
      if (flushTimer) clearTimeout(flushTimer)
      flush()
      stopper?.abort()
      unsubscribe?.()
      for (const entry of open.values()) entry.done()
      open.clear()
    },
    async message(row: MessageRow, push: boolean) {
      if (row.role === 'user') return
      // Part of a turn a Workspace message started: it goes back on that request.
      if (row.event !== null && open.has(row.event)) {
        open.get(row.event)!.said.push(row.text)
        return
      }
      if (row.event === null && row.channel === name && commands.length) {
        const entry = commands.shift()!
        entry.said.push(row.text)
        await finish(entry)
        return
      }
      if (push || row.channel === name) await sendHome(row.text).catch((e) => log(e instanceof Error ? e.message : String(e)))
    },
    async card(card) {
      await askCard(card).catch((e) => log(e instanceof Error ? e.message : String(e)))
    },
  }
}

/** The real Wire: Workspace's runner SDK on the event stream, and the shared tool client. */
function defaultWire(assistant: Assistant, name: string): Wire {
  const link = workspaceLink(assistant.config)
  if ('missing' in link) throw new Error(link.missing)
  const client = workspaceClient(assistant.config)
  return {
    call: (tool, args) => client.callTool(tool, args),
    async connect(signal, onRequest, onEvent) {
      const runner = new Runner({
        mcpUrl: link.mcpUrl,
        token: link.token,
        origin: link.origin,
        harness: 'assistant',
        cursorFile: join(assistant.paths.private, `workspace-chat-${name}.cursor`),
        onRequest,
        onError: (error) => void assistant.store.log('error', `Workspace chat "${name}": ${error instanceof Error ? error.message : String(error)}`),
      })
      runner.channel.on('*', async (event) => {
        if (!event.type.startsWith('reply.')) onEvent(event)
      })
      await runner.connect({ signal })
    },
  }
}

registerChannelKind('workspace', (settings, name) => {
  const { conversation, progressSeconds, wake, wakeSeconds } = settings as { conversation?: unknown; progressSeconds?: unknown; wake?: unknown; wakeSeconds?: unknown }
  if (wake !== undefined && !(Array.isArray(wake) && wake.every((w) => typeof w === 'string'))) throw Error('"wake" of a workspace channel is a list of event types, such as "task.assigned" or "pull_request.*"')
  if (wakeSeconds !== undefined && !(typeof wakeSeconds === 'number' && wakeSeconds >= 0 && wakeSeconds <= 3600)) throw Error('"wakeSeconds" of a workspace channel is a number of seconds from 0 to 3600')
  if (conversation !== undefined && (typeof conversation !== 'string' || !conversation)) throw Error('"conversation" of a workspace channel is a conversation id')
  if (progressSeconds !== undefined && !(typeof progressSeconds === 'number' && progressSeconds >= 1 && progressSeconds <= 600)) throw Error('"progressSeconds" of a workspace channel is a number of seconds from 1 to 600')
  return workspaceChat(name, {
    ...(typeof conversation === 'string' ? { conversation } : {}),
    progressSeconds: (progressSeconds as number | undefined) ?? 5,
    wake: (wake as string[] | undefined) ?? DEFAULT_WAKE,
    wakeSeconds: (wakeSeconds as number | undefined) ?? 30,
  })
})
