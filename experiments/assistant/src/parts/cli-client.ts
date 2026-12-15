// Commands that talk to the running assistant: what it is doing, what waits on you, saying
// something to it, and a conversation in the terminal.
//
//   status   open   send   chat   cards   events   logs   stop   routine   usage
//
// Each uses the HTTP API the dashboard uses (src/routes.ts) through src/cli/client.ts, and
// each has --json. When the assistant is not running, they say so and end with exit code 3.
// ("routine list" is the exception: it reads the settings, so it works either way.)
// To add one: connect(paths, args), then client.get / client.post / client.stream.
// A hint that names a command goes through client.next(), so it keeps --home and --port.

import { flag, noStrayOptions, numberOption, option } from '../cli/args.ts'
import { connect, type Card, type Client, type Live, type State } from '../cli/client.ts'
import { ask, CliError, command, err, EXIT, fail, io, json, misuse, next, oneLine, out, paint, table, write } from '../cli/io.ts'
import type { PartCard, Received } from '../assistant.ts'
import { localStamp, systemClock, zoned } from '../clock.ts'
import { loadConfig } from '../config.ts'
import type { ActivityRow } from '../store.ts'

const GROUP_SEE = 'See what it is doing'
const GROUP_TALK = 'Talk to it'

const two = (n: number) => String(n).padStart(2, '0')
/** "12-14 17:28": short enough for a list, with the day so a long list stays readable. */
const shortTime = (ts: number, tz: string) => {
  const z = zoned(ts, tz)
  return `${two(z.mo)}-${two(z.d)} ${two(z.h)}:${two(z.mi)}`
}
const money = (n: number) => (n ? n.toFixed(n < 1 ? 4 : 2) : '0')
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Anything waiting on the owner: one of the core's three kinds, or a card an add-on part put up. */
type AnyCard = Card | PartCard
const cardKind = (card: AnyCard) => (card.type === 'pitch' ? 'idea' : card.type === 'part' ? 'card' : card.type)
/** What tells one card from another across kinds: each kind numbers its own. */
const cardKey = (card: AnyCard) => (card.type === 'part' ? `part:${card.part}:${card.id}` : `${card.type}:${card.id}`)
const indent = (text: string) => text.split('\n').map((l) => `    ${l}`).join('\n')

/** A card as the terminal shows it: what is asked, and what there is to judge it by. */
function cardText(card: AnyCard): string {
  if (card.type === 'approval') {
    // The reason often says already that outside content was read. Say it once.
    const outside = card.outside && !/outside content/i.test(card.reason) ? ' This turn has read outside content.' : ''
    return [`  Needs your yes (#${card.id}): ${card.summary}`, ...(card.detail ? [indent(card.detail)] : []), `    Why it asks: ${card.reason}${outside}`].join('\n')
  }
  if (card.type === 'question') return [`  Question (#${card.id}): ${card.question}`, ...card.options.map((o, i) => `    ${i + 1}. ${o}`)].join('\n')
  if (card.type === 'part') return [`  ${card.title} (${card.part} ${card.id})`, indent(card.text), ...(card.detail ? [indent(card.detail)] : []), `    You can: ${card.actions.map((a, i) => `${i + 1}. ${a.label}`).join('   ')}`].join('\n')
  return [`  Idea (#${card.id}): ${card.title}`, `    Why: ${card.why}`, `    Plan: ${card.plan}`, ...(card.effort ? [`    Effort: ${card.effort}`] : [])].join('\n')
}

type Answer = { ok: boolean; text: string }

/** What the state says about the layers in force, once the running assistant carries it. */
type LayersInState = { presets?: string[]; modes?: { name: string; until: number | null; why: 'you' | 'schedule' | null }[] }

// --- status ---------------------------------------------------------------------------------------

command({
  name: 'status',
  usage: 'status [--json]',
  summary: 'One screen: is it running, what it is doing, and what waits on you',
  group: GROUP_SEE,
  examples: ['status', 'status --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const client = connect(paths, args)
    noStrayOptions(args, 'status')
    let s: State
    try {
      s = await client.get<State>('api/state')
    } catch (e) {
      // A script that asked for JSON gets JSON for "not running" too; the exit code still says so.
      if (asJson && e instanceof CliError && e.code === EXIT.notRunning) {
        json({ running: false, url: client.url })
        fail('', EXIT.notRunning)
      }
      throw e
    }
    // Which presets it is built from and which modes are on: drawn only when the running assistant says so (an older one does not).
    const { presets, modes } = s as State & LayersInState
    if (asJson)
      return json({ running: true, url: client.url, name: s.name, mode: s.mode, initiative: s.initiative, ...(presets ? { presets } : {}), ...(modes ? { modes } : {}), problems: s.problems, quiet: s.quiet, quietUntil: s.quietUntil, paused: s.paused, overBudget: s.overBudget, working: s.working, lanes: s.lanes, queue: s.queue, cards: s.cards, spent: s.spent, channels: s.channels })
    const tz = s.timezone
    const rows: string[][] = []
    if (s.problems.length) rows.push(['Problems', paint.red(s.problems.join('\n'))])
    if (presets?.length) rows.push(['Presets', presets.join(', then ')])
    if (modes?.length) rows.push(['Modes', modes.map((m) => `${m.name} is on${m.until ? ` until ${localStamp(m.until, tz)}` : ''}${m.why === 'schedule' ? ', by its schedule' : ''}`).join('\n')])
    if (s.paused) rows.push(['Paused', `Routines are paused until ${localStamp(s.paused, tz)}.`])
    if (s.quiet || s.quietUntil) rows.push(['Quiet', s.quietUntil ? `Messages you did not ask for wait until ${localStamp(s.quietUntil, tz)}.` : 'Quiet hours: messages you did not ask for wait until they end.'])
    if (s.overBudget) rows.push(['Budget', `Unasked background work is stopped: ${s.overBudget}.`])
    rows.push(['Working', s.working.length ? s.working.map((w) => `#${w.event} ${oneLine(w.title, 70)} (${w.lane}${w.started ? `, since ${shortTime(w.started, tz)}` : ''})`).join('\n') : 'Nothing right now.'])
    rows.push(['Lanes', Object.entries(s.lanes).map(([name, l]) => `${name}: ${l.model ?? `profile "${l.profile}", the engine's default model`}, ${l.concurrency} at a time`).join('\n')])
    const next = s.queue[0]
    rows.push(['Queue', next ? `${plural(s.queue.length, 'piece')} of work waiting. Next: #${next.id} ${oneLine(next.title, 50)}${next.due > s.now ? ` at ${shortTime(next.due, tz)}` : ''}.` : 'Empty.'])
    const kinds = (['approval', 'question', 'pitch', 'part'] as const).map((type) => [s.cards.filter((c) => c.type === type).length, type === 'pitch' ? 'idea' : type === 'part' ? 'other card' : type] as const).filter(([n]) => n)
    rows.push(['Cards', s.cards.length ? `${s.cards.length} waiting for you (${kinds.map(([n, kind]) => plural(n, kind)).join(', ')}). See them: ${client.next('cards')}` : 'None waiting for you.'])
    rows.push(['Spend', `Today ${money(s.spent.today)}${s.spent.dailyLimit ? ` of ${s.spent.dailyLimit}` : ''}, this month ${money(s.spent.month)}${s.spent.monthlyLimit ? ` of ${s.spent.monthlyLimit}` : ''}.`])
    if (s.channels.length) rows.push(['Channels', s.channels.join(', ')])
    out(`${paint.bold(`${s.name} is running`)} at ${client.url}`)
    out(paint.dim(`Rules "${s.mode}", initiative ${s.initiative}, ${localStamp(s.now, tz)} ${tz}.\n`))
    // Each label once, with the lines that belong to it lined up under each other.
    out(rows.flatMap(([label, text]) => text!.split('\n').map((line, i) => `  ${(i ? '' : label!).padEnd(9)} ${line}`)).join('\n'))
  },
})

command({
  name: 'open',
  usage: 'open [--browser]',
  summary: 'Print the dashboard link that signs you in; --browser also opens it',
  group: GROUP_SEE,
  details: 'The link carries the dashboard key, so treat it like a password. Opening it once signs that browser in.',
  examples: ['open', 'open --browser'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const browser = flag(args, 'browser')
    const client = connect(paths, args)
    noStrayOptions(args, 'open')
    await client.get('api/state')
    if (asJson) json({ url: client.url, link: client.link })
    else out(client.link)
    if (!browser) return
    const opener = process.platform === 'darwin' ? 'open' : 'xdg-open'
    const ran = await io().run(opener, [client.link])
    if (ran.code !== 0) fail(`Could not open a browser with "${opener}". Open the link above yourself.`)
  },
})

// --- saying something -----------------------------------------------------------------------------

command({
  name: 'send',
  usage: 'send <text> [--wait] [--timeout <seconds>]',
  summary: 'Say something to the running assistant; --wait prints its reply',
  group: GROUP_TALK,
  details: 'The message joins the same conversation the dashboard shows. A line that starts with / is one of its commands, such as /status. Without --wait the answer arrives in the dashboard and in "chat".',
  examples: ['send "Remind me to call Ana at five"', 'send --wait "What is on today?"', 'send --wait /status', 'send --wait --json "Summarise my inbox"'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const wait = flag(args, 'wait')
    const timeout = numberOption(args, 'timeout')
    const client = connect(paths, args)
    noStrayOptions(args, 'send')
    const text = args.join(' ').trim()
    if (!text) misuse(`Usage: ${client.next('send <text> [--wait]')}`)
    if (!wait) {
      const got = await client.post<Received>('api/message', { text, channel: 'terminal' })
      if (asJson) return json(got)
      return out(got.how === 'command' ? 'Sent. The answer to a command shows in the dashboard and in chat.' : got.how === 'steered' ? `Sent. It was handed to the turn that is running (#${got.event}).` : `Sent. It is #${got.event} in the queue.`)
    }

    // Listen before sending, so a quick reply cannot slip past.
    const replies: string[] = []
    const ended = new Set<number>()
    let target: Received | undefined
    let told = false
    let settle = () => {}
    const done = () => !!target && (target.how === 'command' ? replies.length > 0 : target.event !== null && ended.has(target.event))
    const seen: Live[] = []
    const take = (live: Live) => {
      if (live.type === 'working' && !live.on) ended.add(live.event)
      else if (live.type === 'message' && target) {
        const m = live.message
        if (target.how === 'command' ? m.role === 'note' && m.channel === 'command' : m.role === 'assistant' && m.event === target.event) replies.push(m.text)
      } else if (live.type === 'changed' && (live.what === 'approvals' || live.what === 'questions') && target && !told) {
        told = true
        err(`It may be waiting for your answer on a card. See it with: ${client.next('cards')}`)
      }
      if (done()) settle()
    }
    const stream = await client.stream((live) => (target ? take(live) : void seen.push(live)))
    let stopped = false
    void stream.ended.then(() => {
      stopped = true
      settle()
    })
    try {
      target = await client.post<Received>('api/message', { text, channel: 'terminal' })
      for (const live of seen) take(live)
      // A command answers at once, or has nothing to say.
      const limit = timeout !== undefined ? timeout * 1000 : target.how === 'command' ? 5000 : 0
      let timedOut = false
      if (!done())
        await new Promise<void>((resolve) => {
          settle = resolve
          if (limit) setTimeout(() => ((timedOut = true), resolve()), limit).unref()
        })
      if (stopped && !done()) fail(`${client.name} stopped before it answered.`, EXIT.notRunning)
      if (timedOut && !done() && target.how !== 'command') fail(`No reply within ${timeout} seconds. It is still working: ${client.next('status')}`)
      let problem: string | undefined
      if (!replies.length && target.event !== null) {
        const found = await client.get<{ event: { status: string; error: string | null } }>(`api/events/${target.event}`)
        problem = found.event.status === 'done' ? undefined : found.event.error || `The turn ended as "${found.event.status}" without a reply.`
      }
      if (asJson) json({ ...target, reply: replies.join('\n\n'), ...(problem ? { error: problem } : {}) })
      else if (replies.length) out(replies.join('\n\n'))
      if (problem) fail(asJson ? '' : problem)
    } finally {
      stream.close()
    }
  },
})

command({
  name: 'stop',
  usage: 'stop [--lane <lane>]',
  summary: 'Stop the answer in progress. The assistant itself keeps running',
  group: GROUP_SEE,
  details: `This cancels the turn that is running in the chat lane, or in the lane you name. To shut the assistant down, press Ctrl+C where it runs or stop its service.`,
  examples: ['stop', 'stop --lane background'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const lane = option(args, 'lane') ?? 'chat'
    const client = connect(paths, args)
    noStrayOptions(args, 'stop')
    const result = await client.post<{ stopped: boolean }>(`api/stop?lane=${encodeURIComponent(lane)}`)
    if (asJson) return json({ lane, ...result })
    out(result.stopped ? `Stopped what was running in the ${lane} lane.` : `Nothing was running in the ${lane} lane.`)
  },
})

// --- cards ----------------------------------------------------------------------------------------

const CARD_VERBS: Record<string, { type: Card['type']; path: string; body: (text: string) => Record<string, string> }> = {
  approve: { type: 'approval', path: 'approvals', body: (note) => ({ decision: 'approve', note }) },
  deny: { type: 'approval', path: 'approvals', body: (note) => ({ decision: 'decline', note }) },
  always: { type: 'approval', path: 'approvals', body: (note) => ({ decision: 'always', note }) },
  answer: { type: 'question', path: 'questions', body: (answer) => ({ answer }) },
  do: { type: 'pitch', path: 'pitches', body: (note) => ({ verdict: 'do', note }) },
  later: { type: 'pitch', path: 'pitches', body: (note) => ({ verdict: 'later', note }) },
  no: { type: 'pitch', path: 'pitches', body: (note) => ({ verdict: 'no', note }) },
  less: { type: 'pitch', path: 'pitches', body: (note) => ({ verdict: 'less', note }) },
}

/** How to answer a card from the terminal: the first choice as a full command, the others by their word. */
function cardHint(card: AnyCard, client: Client): string {
  const others = (words: string[]) => (words.length ? `   (or: ${words.join(', ')})` : '')
  if (card.type === 'approval') return `${client.next(`cards approve ${card.id}`)}${others(['deny', ...(card.offerAlways ? ['always'] : [])])}`
  if (card.type === 'question') return client.next(`cards answer ${card.id} <your answer>`)
  if (card.type === 'part') return `${client.next(`cards press ${card.part} ${card.id} ${card.actions[0]?.id ?? '<action>'}`)}${others(card.actions.slice(1).map((a) => a.id))}`
  return `${client.next(`cards do ${card.id}`)}${others(['later', 'no', 'less'])}`
}

const pressPath = (part: string, id: string) => `api/cards/${encodeURIComponent(part)}/${encodeURIComponent(id)}`

command({
  name: 'cards',
  usage: 'cards | cards approve|deny|always <id> | cards answer <id> <text> | cards do|later|no|less <id> [note] | cards press <part> <id> <action> [note]',
  summary: 'What waits for your answer: approvals, questions, ideas and cards from parts',
  group: GROUP_TALK,
  details:
    'An approval is one exact action that needs your yes: approve, deny, or always (allow this kind from now on, when the card offers it). ' +
    'A question is answered in your own words or with one of its options. An idea is work it proposes: do it, later, no, or less (no, and fewer ideas like this). ' +
    'Each kind numbers its cards on its own, so the word you use says which kind you mean. ' +
    'A part of the assistant (prepared work, a handoff) can put up cards of its own, each with its own buttons: "cards" shows the part, the card\'s id and the actions, and "cards press" presses one.',
  examples: ['cards', 'cards approve 3', 'cards deny 3 "not on the main branch"', 'cards answer 2 "the second one"', 'cards do 5', 'cards later 5 "after the release"', 'cards press prepared 12 accept', 'cards press prepared 12 revise "shorter, and lead with the price"', 'cards --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const client = connect(paths, args)
    noStrayOptions(args, 'cards')
    const [verb = 'list', id, ...rest] = args
    if (verb === 'list') {
      const { cards } = await client.get<State>('api/state')
      if (asJson) return json(cards)
      if (!cards.length) return out('Nothing is waiting for your answer.')
      return out(cards.map((card) => `${cardText(card)}\n    ${paint.dim(cardHint(card, client))}`).join('\n\n'))
    }
    if (verb === 'press') {
      const [cardId, action, ...words] = rest
      if (!id || !cardId || !action) misuse(`Usage: ${client.next('cards press <part> <id> <action> [note]')}\n"${client.next('cards')}" shows each card's part, id and actions.`)
      const result = await client.post<Answer>(pressPath(id, cardId), { action, note: words.join(' ').trim() })
      if (asJson) json(result)
      if (!result.ok) fail(asJson ? '' : result.text || `There is no open card "${cardId}" from ${id}.`)
      if (!asJson) out(result.text || 'Done.')
      return
    }
    const action = CARD_VERBS[verb]
    if (!action) misuse(`"cards ${verb}" is not something cards does. Try: approve, deny, always, answer, do, later, no, less, press.`)
    if (!id || !/^\d+$/.test(id)) misuse(`Give the card's number: ${client.next(`cards ${verb} <id>`)}. "${client.next('cards')}" lists them.`)
    const text = rest.join(' ').trim()
    if (verb === 'answer' && !text) misuse(`Give the answer: ${client.next(`cards answer ${id} <text>`)}`)
    const result = await client.post<Answer>(`api/${action.path}/${id}`, action.body(text))
    if (asJson) json(result)
    if (!result.ok) fail(asJson ? '' : result.text || `There is no open ${action.type === 'pitch' ? 'idea' : action.type} #${id}.`)
    if (!asJson) out(result.text)
  },
})

// --- what it did ----------------------------------------------------------------------------------

type EventLine = { id: number; kind: string; lane: string; status: string; title: string; created: number; started: number | null; finished: number | null; error: string | null }

command({
  name: 'events',
  usage: 'events [--follow] [--limit N] [--status S] [--lane L] [--kind K]',
  summary: 'Recent pieces of work: what woke it, in which lane, how each ended',
  group: GROUP_SEE,
  details: 'A piece of work is one wake: a message from you, a routine, a schedule, an outside event. --follow keeps listing them as they start and end, until you press Ctrl+C.',
  examples: ['events', 'events --limit 50 --status failed', 'events --follow', 'events --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const follow = flag(args, 'follow')
    const query = new URLSearchParams({ limit: String(numberOption(args, 'limit') ?? 20) })
    for (const key of ['status', 'lane', 'kind']) {
      const value = option(args, key)
      if (value) query.set(key, value)
    }
    const client = connect(paths, args)
    noStrayOptions(args, 'events')
    const { timezone: tz } = await client.get<State>('api/state')
    const show = (live: Live) => {
      if (asJson) return json(live)
      if (live.type === 'working') out(`${shortTime(systemClock.now(), tz)}  ${live.on ? 'started' : 'ended  '}  #${live.event} ${live.kind} (${live.lane})`)
      else if (live.type === 'tool') out(paint.dim(`             · #${live.event} ${oneLine(live.text, 110)}`))
    }
    // Listen first and hold what arrives, so nothing falls between the list and the live lines.
    const held: Live[] = []
    let listed = false
    const stream = follow ? await client.stream((live) => (listed ? show(live) : void held.push(live))) : undefined
    const { events } = await client.get<{ events: EventLine[] }>(`api/events?${query}`)
    const line = (e: EventLine) => [`#${e.id}`, shortTime(e.started ?? e.created, tz), e.status, e.lane, `${e.kind}: ${oneLine(e.title, 60)}${e.error ? `  (${oneLine(e.error, 60)})` : ''}`]
    if (asJson && !follow) return json(events)
    if (!asJson) out(events.length ? table([...events].reverse().map(line)) : 'Nothing has happened yet.')
    if (!stream) return
    held.forEach(show)
    listed = true
    await stream.ended
    err(`${client.name} stopped.`)
  },
})

command({
  name: 'logs',
  usage: 'logs [--follow] [--limit N]',
  summary: 'The activity log: every tool call, question, refusal and error',
  group: GROUP_SEE,
  details: 'One line per thing it did or was refused. --follow keeps printing new lines until you press Ctrl+C.',
  examples: ['logs', 'logs --limit 200', 'logs --follow', 'logs --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const follow = flag(args, 'follow')
    const limit = numberOption(args, 'limit') ?? 40
    const client = connect(paths, args)
    noStrayOptions(args, 'logs')
    const { timezone: tz } = await client.get<State>('api/state')
    let last = 0
    const print = (rows: ActivityRow[]) => {
      for (const row of [...rows].reverse()) {
        if (row.id <= last) continue
        last = row.id
        if (asJson && follow) json(row)
        else if (!asJson) out(`${shortTime(row.at, tz)}  ${row.kind.padEnd(8)} ${row.event ? `#${row.event} ` : ''}${oneLine(row.text, 140)}`)
      }
    }
    const first = await client.get<{ activity: ActivityRow[] }>(`api/activity?limit=${limit}`)
    if (asJson && !follow) return json([...first.activity].reverse())
    print(first.activity)
    if (!follow) return
    // The stream says that something happened; the log lines themselves are then fetched.
    let pending: NodeJS.Timeout | undefined
    const fetchNew = () => {
      pending = undefined
      client.get<{ activity: ActivityRow[] }>('api/activity?limit=100').then((got) => print(got.activity), () => {})
    }
    const soon = () => (pending ??= setTimeout(fetchNew, 150))
    const stream = await client.stream(soon)
    const tick = setInterval(soon, 2000)
    await stream.ended
    clearInterval(tick)
    clearTimeout(pending)
    err(`${client.name} stopped.`)
  },
})

command({
  name: 'routine',
  usage: 'routine [list] | routine run <name>',
  summary: 'List the routines with their schedules and prompt files, or run one now',
  group: GROUP_SEE,
  details:
    'A routine is something it does on a timer, such as the heartbeat or the morning brief. The list comes from the settings, so it works whether or not the assistant is running; when it is, the list also says when each runs next. ' +
    '"routine run" needs the running assistant. Running one now does not change when it runs next. To see what a routine would be told, without running it: prompt --routine <name>.',
  examples: ['routine', 'routine list --json', 'routine run morning', 'routine run heartbeat --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const client = connect(paths, args)
    noStrayOptions(args, 'routine')
    // "routine morning" still runs it, as it always did.
    const [verb = 'list', second] = args
    const name = verb === 'run' ? second : verb === 'list' ? undefined : verb
    if (verb === 'run' && !name) misuse(`Say which one: ${client.next('routine run <name>')}. "${client.next('routine')}" lists them.`)
    if (!name) {
      const config = loadConfig(paths)
      // The settings say what there is. Only a running assistant knows when each is due next.
      const running = await client.get<State>('api/state').catch(() => undefined)
      const nextOf = (routine: string) => running?.routines.find((r) => r.name === routine)?.next
      const rows = Object.entries(config.routines).map(([routine, r]) => ({
        name: routine,
        enabled: r.enabled,
        when: r.cron ?? `every ${r.everyMinutes} min`,
        lane: r.lane,
        prompt: r.prompt,
        // Why it would not run even when its time comes.
        held: !r.enabled ? 'off' : r.minInitiative > config.initiative ? `needs initiative ${r.minInitiative}` : '',
        next: nextOf(routine) || null,
      }))
      if (asJson) return json(rows)
      if (!rows.length) return out('There are no routines.')
      out(table([['Routine', 'When', 'Lane', 'Prompt file', running ? 'Next' : ''], ...rows.map((r) => [r.name, r.when, r.lane, r.prompt, r.held || (r.next ? shortTime(r.next, config.timezone) : '')])]))
      return out(paint.dim(`\n${running ? '' : `${config.name} is not running, so nothing runs until it is started. `}What one would be told: ${next(paths, 'prompt --routine <name>')}   Change one: ${next(paths, 'config doc routines')}`))
    }
    const { routines } = await client.get<State>('api/state')
    if (!routines.some((r) => r.name === name)) fail(`There is no routine called "${name}". Known: ${routines.map((r) => r.name).join(', ') || 'none'}.`)
    const { event } = await client.post<{ event: number }>(`api/routines/${encodeURIComponent(name)}/run`)
    if (asJson) return json({ routine: name, event })
    out(`Running ${name} now as #${event}. Follow it with: ${client.next('events --follow')}`)
  },
})

type UsageRow = { day: string; lane: string; model: string; turns: number; tokens: number; cost: number }
type UsageSum = { turns: number; tokens: number; cost: number }

/** Rows added up by one of their columns, in the order first seen. */
function sumBy(rows: UsageRow[], key: (row: UsageRow) => string): [string, UsageSum][] {
  const sums = new Map<string, UsageSum>()
  for (const r of rows) {
    const sum = sums.get(key(r)) ?? { turns: 0, tokens: 0, cost: 0 }
    sums.set(key(r), { turns: sum.turns + r.turns, tokens: sum.tokens + r.tokens, cost: sum.cost + r.cost })
  }
  return [...sums]
}

command({
  name: 'usage',
  usage: 'usage [--days N] [--detail]',
  summary: 'Turns, tokens and cost: a total, by day, and by lane and model',
  group: GROUP_SEE,
  details: 'It opens with the total, then one line per day, then one per lane and model. --detail lists every day, lane and model on its own line, which is long. Costs are what the engine reports, in the provider\'s currency.',
  examples: ['usage', 'usage --days 7', 'usage --detail', 'usage --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const detail = flag(args, 'detail')
    const days = numberOption(args, 'days') ?? 30
    const client = connect(paths, args)
    noStrayOptions(args, 'usage')
    const got = await client.get<{ since: string; rows: UsageRow[]; limits: { dailyCost: number; monthlyCost: number } }>(`api/usage?days=${days}`)
    if (asJson) return json(got)
    if (!got.rows.length) return out(`No model use since ${got.since}.`)
    const [[, total]] = sumBy(got.rows, () => '') as [[string, UsageSum]]
    // One precision for every cost in the listing: cents, or more digits when the amounts are that small.
    const digits = got.rows.every((r) => !r.cost || r.cost >= 0.01) ? 2 : 4
    const cells = (r: UsageSum) => [String(r.turns), r.tokens.toLocaleString('en-US'), r.cost.toFixed(digits)]
    out(`Since ${got.since}: ${plural(total!.turns, 'turn')}, ${total!.tokens.toLocaleString('en-US')} tokens, cost ${total!.cost.toFixed(digits)}.\n`)
    if (detail) out(table([['Day', 'Lane', 'Model', 'Turns', 'Tokens', 'Cost'], ...got.rows.map((r) => [r.day, r.lane, r.model || 'unknown', ...cells(r)])]))
    else {
      out(table([['Day', 'Turns', 'Tokens', 'Cost'], ...sumBy(got.rows, (r) => r.day).map(([day, sum]) => [day, ...cells(sum)])]))
      out(`\n${table([['Lane', 'Model', 'Turns', 'Tokens', 'Cost'], ...sumBy(got.rows, (r) => `${r.lane}\n${r.model || 'unknown'}`).map(([key, sum]) => [...key.split('\n'), ...cells(sum)])])}`)
    }
    const { dailyCost, monthlyCost } = got.limits
    out(paint.dim(`\nCost limits for unasked background work: ${dailyCost ? `${dailyCost} a day` : 'none a day'}, ${monthlyCost ? `${monthlyCost} a month` : 'none a month'}.${detail ? '' : ` Every row: ${client.next('usage --detail')}`}`))
  },
})

// --- chat -----------------------------------------------------------------------------------------

const CARD_KEYS: Record<Card['type'], Record<string, string>> = {
  approval: { y: 'approve', yes: 'approve', n: 'deny', no: 'deny', a: 'always', always: 'always' },
  question: {},
  pitch: { d: 'do', do: 'do', l: 'later', later: 'later', n: 'no', no: 'no', x: 'less', less: 'less' },
}
const cardPrompt = (card: AnyCard) =>
  card.type === 'approval'
    ? `  y = yes, n = no${card.offerAlways ? ', a = always allow this kind' : ''}, Enter = decide later > `
    : card.type === 'question'
      ? `  Your answer${card.options.length ? ' (a number, or your own words)' : ''}, Enter = answer later > `
      : card.type === 'part'
        ? `  ${card.actions.map((a, i) => `${i + 1} = ${a.label}`).join(', ')}, Enter = decide later > `
        : '  d = do it, l = later, n = no, x = no and fewer like this, Enter = decide later > '

async function chat(client: Client) {
  // At a keyboard a card is brought up and the next line typed answers it. Lines from a pipe or a
  // file were written before any card existed, so they are always messages: cards are only listed.
  const interactive = io().interactive
  const first = await client.get<State>('api/state')
  let cards: AnyCard[] = first.cards
  /** Cards brought up in this session, so each is shown once. */
  const handled = new Set<string>()
  /** The card on screen, which the next line typed answers. */
  let showing: AnyCard | undefined
  /** Work this session started that has not ended yet. */
  const busy = new Set<number>()
  const ended = new Set<number>()
  /** Text already printed piece by piece, by the work it belongs to, so the finished message is not printed twice. */
  const streamed = new Map<number, string>()
  /** Card lists being fetched. Until they are in, the next line is not read, or it could miss its card. */
  let fetching = 0
  let commandUntil = 0
  let over = false
  let midLine = false
  let prompt = ''
  let wake = () => {}

  const say = (text: string) => {
    if (midLine || (prompt && interactive)) write('\n')
    midLine = false
    out(text)
    if (prompt && interactive) write(prompt)
  }
  const question = async (text: string) => {
    prompt = text
    const line = await ask(interactive ? text : '')
    prompt = ''
    return line
  }
  /** Bring the next waiting card up, also while the person sits at the prompt: what they type next then answers it. */
  const present = () => {
    if (!interactive) {
      // Listed once each, with the command that answers it. Nothing that was piped in is taken as an answer.
      for (const card of cards.filter((c) => !handled.has(cardKey(c)))) {
        handled.add(cardKey(card))
        say(`${cardText(card)}\n    ${cardHint(card, client)}`)
      }
      return
    }
    if (showing) return
    showing = cards.find((c) => !handled.has(cardKey(c)))
    if (!showing) return
    handled.add(cardKey(showing))
    if (prompt) prompt = cardPrompt(showing)
    say(cardText(showing))
  }
  const answerCard = async (card: AnyCard, typed: string) => {
    if (!typed) {
      showing = undefined
      return say(`  Left for later. "${client.next('cards')}" lists what waits.`)
    }
    const failed = (e: unknown) => ({ ok: false, text: e instanceof Error ? e.message : String(e) })
    let result: Answer
    if (card.type === 'part') {
      const action = card.actions[+typed - 1] ?? card.actions.find((a) => a.id.toLowerCase() === typed.toLowerCase())
      if (!action) return say(`  Type ${card.actions.map((_a, i) => i + 1).join(', ')}, or press Enter to decide later.`)
      showing = undefined
      result = await client.post<Answer>(pressPath(card.part, card.id), { action: action.id, note: '' }).catch(failed)
    } else {
      const picked = card.type === 'question' ? (card.options[+typed - 1] ?? typed) : CARD_KEYS[card.type][typed.toLowerCase()]
      if (!picked) return say(card.type === 'approval' ? '  Type y or n, or press Enter to decide later.' : '  Type d, l, n or x, or press Enter to decide later.')
      showing = undefined
      const action = card.type === 'question' ? CARD_VERBS.answer! : CARD_VERBS[picked]!
      result = await client.post<Answer>(`api/${action.path}/${card.id}`, action.body(card.type === 'question' ? picked : '')).catch(failed)
    }
    say(`  ${result.text || (result.ok ? 'Done.' : `That ${cardKind(card)} is no longer open.`)}`)
  }

  const stream = await client.stream((live: Live) => {
    if (live.type === 'delta') {
      if (live.lane !== 'chat') return
      if (!midLine && prompt && interactive) write('\n')
      write(live.text)
      midLine = !live.text.endsWith('\n')
      streamed.set(live.event, (streamed.get(live.event) ?? '') + live.text)
    } else if (live.type === 'tool') {
      if (live.lane === 'chat') say(paint.dim(`  · ${oneLine(live.text, 160)}`))
    } else if (live.type === 'message') {
      const m = live.message
      if (m.role === 'user') {
        if (m.channel !== 'terminal') say(paint.dim(`(you, from ${m.channel ?? 'elsewhere'}) ${m.text}`))
      } else if (m.role === 'assistant') {
        const already = m.event === null ? '' : (streamed.get(m.event) ?? '').trim()
        if (m.event !== null) streamed.delete(m.event)
        if (already && already.endsWith(m.text.trim())) {
          if (midLine) write('\n')
          midLine = false
        } else say(m.text)
      } else {
        say(m.text)
        commandUntil = 0
      }
      wake()
    } else if (live.type === 'working') {
      if (live.on) return
      ended.add(live.event)
      busy.delete(live.event)
      wake()
    } else if (live.what === 'approvals' || live.what === 'questions' || live.what === 'pitches' || live.what === 'cards') {
      fetching++
      client
        .get<State>('api/state')
        .then((s) => {
          cards = s.cards
          // A card answered somewhere else is no longer this terminal's to answer.
          if (showing && !cards.some((c) => cardKey(c) === cardKey(showing!))) showing = undefined
          if (prompt) present()
        }, () => {})
        .finally(() => {
          fetching--
          wake()
        })
    }
  })
  void stream.ended.then(() => {
    over = true
    wake()
  })
  /** Wait for news from the stream, but look again after a moment in any case. */
  const news = () =>
    new Promise<void>((resolve) => {
      wake = resolve
      setTimeout(resolve, 250).unref()
    })

  out(`You are talking to ${first.name}. /quit leaves, /help lists its commands.${cards.length ? ` ${plural(cards.length, 'card')} waiting for your answer:` : ''}`)
  try {
    for (;;) {
      if (over) return say(`${first.name} stopped.`)
      present()
      // While it works on what was said, wait for it: the reply, a card, or the end of the turn.
      if (!showing && (busy.size || fetching || commandUntil > systemClock.now())) {
        await news()
        continue
      }
      const typed = await question(showing ? cardPrompt(showing) : '> ')
      if (typed === undefined) return
      const text = typed.trim()
      if (/^\/(quit|exit|q)$/.test(text)) return
      if (showing) {
        await answerCard(showing, text)
        continue
      }
      if (!text) continue
      const got = await client.post<Received>('api/message', { text, channel: 'terminal' })
      if (got.how === 'command') commandUntil = systemClock.now() + 3000
      else if (got.event !== null && !ended.has(got.event)) busy.add(got.event)
    }
  } finally {
    if (midLine) write('\n')
    stream.close()
  }
}

command({
  name: 'chat',
  usage: 'chat',
  summary: 'A conversation with the running assistant, here in the terminal',
  group: GROUP_TALK,
  details:
    'It is the same conversation the dashboard shows. The reply is printed as it is written. When it needs your yes, has a question or proposes an idea, the card is shown and one key answers it. ' +
    'Lines that start with / are its own commands (/help lists them); /quit leaves, and the assistant keeps running. ' +
    'Piped input works too: each line is sent in turn as a message. Cards that wait are then listed once with the command that answers each, and no piped line is taken as an answer to a card.',
  examples: ['chat', 'chat < questions.txt'],
  async run({ paths, args }) {
    const client = connect(paths, args)
    noStrayOptions(args, 'chat')
    await chat(client)
  },
})
