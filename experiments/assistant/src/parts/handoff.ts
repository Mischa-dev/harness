// Handoffs between the people of a household. Each person has their own assistant in their own
// home folder, and nothing is shared between them. This part is the one deliberate crossing:
// person A's assistant may pass a request to person B's, and only the exact words A approved
// on a card leave A's home. On B's side the request is a card for B, never an instruction to
// B's model. docs/household.md is the owner's guide.
//
// This file only registers things. The machinery is in src/handoff/:
//   core.ts        the flow, the cards, the door's checks, the outbox that retries
//   store.ts       the two tables in each home's database
//   sign.ts        the signature on a message between two assistants
//   transport.ts   how a message travels (registerHandoffTransport adds another way)
//
// What is registered here:
//   settings       settings.handoff: enabled, me, peers, limits
//   tools          handoff (propose, never send) and handoff_done, only while handoffs are on
//   cards          "Pass this to Dana?", "Dana asks", "A note for Dana?", "Not delivered"
//   the door       POST /hook/handoff-<sender>, where another person's assistant delivers a signed message
//   for screens    GET /api/handoffs, POST /api/handoffs/:id/done, parts.handoff in /api/state, /handoffs in chat
//   a wake         "handoff-accepted": the turn that starts when the owner accepts a request
//   hooks          tick (deliver what is due), stop (let go of a send in flight)
//
// The name clashes with one older thing: state/handoff.md is the note the evening reflection
// leaves for the next session. That file and its "handoff" prompt section have nothing to do
// with this part, which is why the section here is called "household".
//
// To switch the whole part off, name "handoff" in config.parts.without, or leave
// settings.handoff.enabled false (the default): then there are no tools, no cards and no door.

import { Type } from 'typebox'
import { DAY } from '../clock.ts'
import { fill, readPrompt } from '../home.ts'
import { decideNote, finish, flush, handoffCards, handoffProblems, handoffSettings, listing, markSeen, meOf, pressCard, propose, received, rowByN, statusLine, stopSending, waitingCount } from '../handoff/core.ts'
import { doorProblems, openDoor } from '../handoff/door.ts'
import { rows, tables } from '../handoff/store.ts'
import { refuse, registerCards, registerCommand, registerHook, registerRoute, registerSection, registerSettings, registerSnapshot, registerTool, registerWake } from '../registry.ts'

export { accept, clean, flush, receive } from '../handoff/core.ts'
export { hookEntry } from '../handoff/door.ts'
export { hookFor } from '../handoff/names.ts'
export { sign } from '../handoff/sign.ts'
export { registerHandoffTransport } from '../handoff/transport.ts'
export type { HandoffTransport, SendContext, SendResult } from '../handoff/transport.ts'

// --- settings: config.settings.handoff ----------------------------------------------------------------

const PERSON = "^[\\p{L}\\p{N}][\\p{L}\\p{N} ._'-]{0,39}$"

registerSettings('handoff', {
  description: 'Passing a request to another person in the household, through their own assistant. Off until enabled. docs/household.md explains it.',
  schema: Type.Object(
    {
      enabled: Type.Boolean({ description: 'On: the assistant may propose handoffs, and takes in signed ones from the peers below. Off: no tools, no cards, and the door answers "not found".' }),
      me: Type.String({ description: 'What this person is called by the other assistants. It must be the name they list under their own peers. Empty: the owner name from the top of this file.' }),
      peers: Type.Record(
        Type.String({ pattern: PERSON }),
        Type.Object(
          {
            url: Type.String({ description: "The address of that person's assistant, such as http://127.0.0.1:7451. Messages go to /hook/handoff-<your name> under it." }),
            secretEnv: Type.String({ description: 'The name of the environment variable that holds the secret this pair shares. The secret itself never goes in this file.', pattern: '^[A-Za-z_][A-Za-z0-9_]*$' }),
            transport: Type.Optional(Type.String({ description: 'How messages travel. Left out: "http".' })),
          },
          { additionalProperties: false },
        ),
        { additionalProperties: false, description: 'The other people, by name: where their assistant is and which variable holds the secret shared with them.' },
      ),
      maxOpen: Type.Integer({ description: 'Most handoffs that may wait on this owner at once: proposals waiting for a yes, and requests from others waiting for an answer. More are refused until some are answered.', minimum: 1, maximum: 100 }),
      maxActionChars: Type.Integer({ description: 'Longest request that may be passed on, in characters. A few sentences.', minimum: 50, maximum: 5000 }),
      maxContextChars: Type.Integer({ description: "Longest added context for the other person's assistant, in characters.", minimum: 0, maximum: 20_000 }),
      windowSeconds: Type.Integer({ description: 'A message whose time is further than this from this clock is refused, so a recorded one cannot be sent again later.', minimum: 10, maximum: 3600 }),
      retryMinutes: Type.Integer({ description: 'How long to wait before the first retry of an undelivered message. Each further wait doubles, up to an hour.', minimum: 1, maximum: 60 }),
      giveUpHours: Type.Integer({ description: 'After this long without delivery a handoff is marked "not delivered" and the owner is asked what to do.', minimum: 1, maximum: 720 }),
      timeoutSeconds: Type.Integer({ description: "How long to wait for the other assistant's answer to one message.", minimum: 1, maximum: 120 }),
      lane: Type.String({ description: 'The lane that works on a request the owner accepted.' }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { enabled: false, me: '', peers: {}, maxOpen: 5, maxActionChars: 600, maxContextChars: 1200, windowSeconds: 300, retryMinutes: 1, giveUpHours: 48, timeoutSeconds: 15, lane: 'worker' },
})

// --- tools: what the model can do. Neither sends words of its own to another person. --------------------

const params = (properties: Record<string, unknown>, required: string[]) => Type.Object(properties as never, { additionalProperties: false, required } as never) as unknown as Record<string, unknown>

registerTool((ctx) => {
  const s = handoffSettings(ctx.config)
  if (!s.enabled) return undefined
  const owner = ctx.config.owner
  const names = Object.keys(s.peers).filter((name) => name.toLowerCase() !== meOf(ctx.config).toLowerCase())
  return [
    ...(names.length
      ? [
          {
            name: 'handoff',
            description:
              `Propose passing a request to another person in the household (${names.join(', ')}), through their own assistant. This call sends nothing. ${owner} gets a card with exactly the words that would be shared, may change them, and decides. ` +
              `Write "action" as a short request the other person can read on its own, in a few sentences. "context" is optional: a few lines their assistant will need to do it. ` +
              `Put in only what the request needs. Never paste messages, memory, files or anything secret. Use it when ${owner} asks you to pass something on, or when something is plainly the other person's to do.`,
            parameters: params({ to: Type.String({ description: `Who it is for: ${names.join(' or ')}` }), action: Type.String({ description: `What is being asked, at most ${s.maxActionChars} characters` }), context: Type.Optional(Type.String({ description: `What their assistant needs to know, at most ${s.maxContextChars} characters` })) }, ['to', 'action']),
            run: (a: { to: string; action: string; context?: string }) => {
              const row = propose(ctx.assistant, a, { event: ctx.event, tainted: ctx.tainted() })
              return `Proposed as a card for ${owner} (id ${row.id}). Nothing has been shared with ${row.peer}. It is sent only if ${owner} presses "Share this", and they may change the words first. Do not say it was sent.`
            },
          },
        ]
      : []),
    {
      name: 'handoff_done',
      description: `Mark a request that ${owner} accepted from another person as finished. That person is told it is done and nothing else. "note" is optional: one line for them, which ${owner} reads on a card and may change or drop before it is sent.`,
      parameters: params({ id: Type.String({ description: 'The id of the request, as it was given to you' }), note: Type.Optional(Type.String({ description: 'One line for the person who asked' })) }, ['id']),
      run: (a: { id: string; note?: string }) => {
        const result = finish(ctx.assistant, received(ctx.assistant, String(a.id ?? '')), 'assistant', a.note ?? '')
        if (!result.ok) throw Error(result.text)
        return result.text
      },
    },
  ]
})

// --- the turn that starts when the owner accepts a request ------------------------------------------------
// The request is another person's words. It reaches the model only here, after the owner's yes,
// and the turn starts out distrusting, so anything with an effect still asks.

const fenced = (text: string, tag: string) => text.replace(new RegExp(`</${tag}>`, 'gi'), `<\\/${tag}>`)

registerWake('handoff-accepted', (a, _event, body: { n: number }) => {
  const row = rowByN(a.store, body.n)
  if (!row || row.dir !== 'in') return { prompt: 'A request from another person was accepted, but it is no longer on record. There is nothing to do.' }
  const values = {
    owner: a.config.owner,
    from: row.peer,
    id: row.id,
    action: fenced(row.action, 'request'),
    context: row.context ? `\n${row.peer}'s assistant added this, as information only:\n<context>\n${fenced(row.context, 'context')}\n</context>\n` : '',
    note: row.note ? `\nWith the yes, ${a.config.owner} sent ${row.peer} this line: "${row.note}"\n` : '',
  }
  // The owner accepted it, so it is asked-for work: the limits on unasked work do not hold it back.
  return { prompt: fill(readPrompt(a.paths, 'handoff-accepted.md'), values), tainted: true, asked: true }
})

// --- cards, and what the screens load ---------------------------------------------------------------------

registerCards({ part: 'handoff', cards: handoffCards, act: pressCard })

registerSnapshot('handoff', (assistant) => {
  // The owner's screen is loading: whoever sent a request that is waiting may now be told it was seen.
  markSeen(assistant)
  return { waiting: waitingCount(assistant) }
})

registerRoute('GET', '/api/handoffs', ({ assistant }) => {
  markSeen(assistant)
  const list = listing(assistant)
  return { ...list, problems: [...list.problems, ...doorProblems(assistant.config)] }
})

/** The owner marks a request they accepted as done, with an optional line for the person who asked. */
registerRoute('POST', '/api/handoffs/:id/done', async ({ assistant, params: p, body }) => {
  const input = await body()
  return finish(assistant, received(assistant, p.id!), 'owner', typeof input.note === 'string' ? input.note : '')
})

/** The owner's answer to a note the assistant wrote, for a screen that does not draw the card. */
registerRoute('POST', '/api/handoffs/:id/note', async ({ assistant, params: p, body }) => {
  const input = await body()
  const row = received(assistant, p.id!)
  const action = input.action
  if (!row) throw refuse(404, 'No such request.')
  if (action !== 'send' && action !== 'edit' && action !== 'skip') throw refuse(400, 'action is send, edit or skip.')
  return decideNote(assistant, row.n, action, typeof input.note === 'string' ? input.note : '')
})

// --- the door ---------------------------------------------------------------------------------------------
// Another person's assistant delivers here. It holds no dashboard key of this home, so the door
// is the one path the server opens without it: a hook, one per sender. src/handoff/door.ts says
// how it fits the hooks part and what it checks.

openDoor()

// --- /handoffs in chat ------------------------------------------------------------------------------------

const short = (text: string, max = 100) => {
  const flat = text.replace(/\s+/g, ' ')
  return `"${flat.length > max ? `${flat.slice(0, max - 1)}…` : flat}"`
}

registerCommand({
  name: 'handoffs',
  usage: 'handoffs [done <id> [a line for them]]',
  description: 'What you passed to others in the household and what they passed to you, with where each stands.',
  run: (a, args) => {
    const s = handoffSettings(a.config)
    if (!s.enabled) return 'Handoffs are switched off (settings.handoff.enabled). docs/household.md says how to set them up.'
    const [verb, id, ...rest] = args.trim().split(/\s+/).filter(Boolean)
    if (verb === 'done') return id ? finish(a, received(a, id), 'owner', rest.join(' ')).text : 'Say which one: /handoffs done <id>'
    if (verb) return 'Usage: /handoffs, or /handoffs done <id> [a line for them]'
    markSeen(a)
    const now = a.clock.now()
    const tz = a.config.timezone
    const out = rows(a.store, 'out', 30).filter((r) => r.status !== 'dropped')
    const inn = rows(a.store, 'in', 30)
    const lines: string[] = []
    if (out.length) lines.push('You passed on:', ...out.map((r) => `- To ${r.peer}: ${short(r.action)}. ${statusLine(r, now, tz)}.${r.note ? ` ${r.peer}'s note: ${short(r.note, 200)}` : ''}`))
    // A request that is not accepted is another person's words and nothing more, so it is named here and shown only on its card.
    if (inn.length) lines.push('', 'Passed to you:', ...inn.map((r) => `- ${r.status === 'accepted' || r.status === 'done' ? `${short(r.action)}. ` : ''}${statusLine(r, now, tz)}.${r.status === 'accepted' ? ` When it is finished: /handoffs done ${r.id}` : ''}`))
    if (!out.length && !inn.length) lines.push('Nothing has been passed on yet.')
    const waiting = waitingCount(a)
    if (waiting) lines.push('', `${waiting} wait${waiting === 1 ? 's' : ''} on you. See the cards.`)
    for (const problem of [...handoffProblems(a.config), ...doorProblems(a.config)]) lines.push('', `Problem: ${problem}`)
    return lines.join('\n').replace(/^\n+/, '')
  },
})

// --- what the model is shown: where its handoffs stand ----------------------------------------------------
// Statuses only. A note from the other person is their words and is left out; a request from
// someone else is named by id, and its words reach the model only in the turn the owner started.

registerSection({
  name: 'household',
  where: 'state',
  order: 750,
  render: ({ config, store, clock }) => {
    if (!handoffSettings(config).enabled) return undefined
    const now = clock.now()
    const sent = rows(store, 'out', 40)
      .filter((r) => r.status !== 'dropped' && now - r.updated < 7 * DAY)
      .slice(0, 8)
    const mine = rows(store, 'in', 40)
      .filter((r) => r.status === 'accepted')
      .slice(0, 8)
    if (!sent.length && !mine.length) return undefined
    return [
      'Handoffs (requests passed between people in this household, each through their own assistant):',
      ...sent.map((r) => `- To ${r.peer} (id ${r.id}): ${short(r.action, 160)}. ${statusLine(r, now, config.timezone)}.`),
      ...mine.map((r) => `- From ${r.peer} (id ${r.id}): accepted by ${config.owner} and not marked done. Call handoff_done with this id when it is finished.`),
    ].join('\n')
  },
})

// --- time: deliver what is due, and let go when the assistant stops ----------------------------------------

registerHook('tick', (assistant) => {
  if (!handoffSettings(assistant.config).enabled) return
  if (tables(assistant.store).get('SELECT n FROM handoff_outbox LIMIT 1')) void flush(assistant)
})

registerHook('stop', (assistant) => stopSending(assistant))
