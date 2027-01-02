// The life model: the people, projects, places, preferences, recurring facts and promises in the
// owner's life, kept by the assistant and used in every turn. docs/life.md is the owner's guide.
//
// This file only registers the pieces. The machinery is in src/life/:
//   model.ts     the tables, the trust rule (what the owner said beats outside text), search
//   mirror.ts    the readable Markdown copy under state/life/, read back when the owner edits it
//   book.ts      the operations the tools, routes and commands share
//   extract.ts   learning from the conversation: a no-tools model call, checked by code
//   context.ts   the "life" section at the start of every turn
//   follow.ts    promises as loops (reminders) and late promises to the owner as follow-up drafts
//   views.ts     what the dashboard's People & projects view reads
//   settings.ts  config.settings.life
//
// The words the model reads are prompts/life.md, life-extract.md and life-followup.md; the
// sentences the chat commands say are registered below under "life.". To switch the whole part
// off, set "settings": { "life": { "enabled": false } } in config.json, or name "life" in
// config.parts.without.

import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import { localStamp, MINUTE } from '../clock.ts'
import { provide, refuse, registerCommand, registerHook, registerRoute, registerSection, registerSettings, registerSnapshot, registerTool, registerWake, type ToolContext } from '../registry.ts'
import { registerWords, say } from '../words.ts'
import { actOnCommitment, addFact, begin, commitmentWords, createCommitment, createThing, describeThing, dropFactAs, editFact, find, finish, forget, note, renameOrForgetThing, waitingOn, whoIs } from '../life/book.ts'
import { lifeHow, renderLife } from '../life/context.ts'
import { learnFromMessages } from '../life/extract.ts'
import { FOLLOWUP_KIND, followUpWake, queueFollowUps } from '../life/follow.ts'
import { syncIn } from '../life/mirror.ts'
import { clean, KINDS, tables, type Provenance, type Source } from '../life/model.ts'
import { lifeSettings, lifeSettingsPart } from '../life/settings.ts'
import { overview, page } from '../life/views.ts'

registerSettings('life', lifeSettingsPart)

const on = (a: Pick<Assistant, 'config'>) => lifeSettings(a.config).enabled

// --- the tools ------------------------------------------------------------------------------------------

const obj = (properties: Record<string, unknown>, required: string[] = Object.keys(properties)) =>
  Type.Object(properties as never, { additionalProperties: false, required } as never) as unknown as Record<string, unknown>
const opt = <T>(schema: T) => Type.Optional(schema as never) as unknown as T

/** Where a note from this turn comes from. A turn that read outside text notes as "outside", whatever it says. */
function fromTurn(ctx: ToolContext, from: string | undefined, confidence: number | undefined): Provenance {
  const event = ctx.event === null ? undefined : ctx.store.event(ctx.event)
  const source: Source = ctx.tainted() ? 'outside' : event?.kind === 'chat' ? 'said' : 'assistant'
  const origin = clean(from, 200) || (event ? `${event.kind === 'chat' ? 'conversation' : event.kind} #${event.id}, ${localStamp(event.created, ctx.config.timezone)}` : 'a turn')
  return { source, origin, at: event?.created ?? ctx.clock.now(), confidence: typeof confidence === 'number' ? Math.min(1, Math.max(0, confidence)) : 0.9 }
}

const FIELD_HELP = 'Fields: a person has knows (how the owner knows them, one), alias, contact (email, phone, handle), matters (what matters to them now), note; a project has goal, status, next (one each), people, note, alias; a place has address (one), alias, note; a preference or a fact has note.'

registerTool((ctx) => {
  if (!on(ctx)) return undefined
  const owner = ctx.config.owner
  return [
    {
      name: 'life_note',
      description:
        `Record what you learn about ${owner}'s life, so it is there in later turns: a person, a project, a place, a preference or a recurring fact, or a promise. ` +
        `For a person, project, place, preference or fact: give kind, name, and facts as field and value pairs. ${FIELD_HELP} A field that takes one value replaces the old one; the others add a line. Give lastContact ("now" or YYYY-MM-DD) when ${owner} was in touch with a person. ` +
        `For a promise: kind "commitment", name (the other person), direction "mine" (${owner} promised it) or "theirs" (someone promised it to ${owner}), what, and due (YYYY-MM-DD HH:MM) when there is one. A promise of ${owner}'s with a due time reminds them before it is due; a late promise to ${owner} gets a follow-up draft. To close or change one, give its id and status "done" or "dropped". ` +
        `What ${owner} wrote or said is never replaced by text from outside: in a turn that read an email or a web page, what you note is marked as from outside.`,
      parameters: obj(
        {
          kind: Type.Union([...KINDS, 'commitment'].map((k) => Type.Literal(k))),
          name: Type.String({ description: 'The name of the person, project, place, preference or fact. For a commitment: the other person ("" for nobody in particular).' }),
          facts: opt(Type.Array(obj({ field: Type.String(), value: Type.String() }), { description: 'What to note, one line each.' })),
          lastContact: opt(Type.String({ description: '"now", or YYYY-MM-DD: when the owner was last in touch with this person.' })),
          direction: opt(Type.Union([Type.Literal('mine'), Type.Literal('theirs')], { description: 'For a commitment.' })),
          what: opt(Type.String({ description: 'For a commitment: what was promised, in a few words.' })),
          due: opt(Type.String({ description: 'For a commitment: YYYY-MM-DD HH:MM, or YYYY-MM-DD.' })),
          status: opt(Type.Union([Type.Literal('open'), Type.Literal('done'), Type.Literal('dropped')], { description: 'For a commitment you change by id.' })),
          id: opt(Type.Integer({ description: 'For a commitment: its number, to change or close it.' })),
          confidence: opt(Type.Number({ minimum: 0, maximum: 1, description: 'How sure you are, 0 to 1. Default 0.9.' })),
          from: opt(Type.String({ description: 'Where you learned it, in a few words, when it was not this conversation (a mail from Ana on 12 December).' })),
        },
        ['kind', 'name'],
      ),
      run: (input: Parameters<typeof note>[1] & { confidence?: number; from?: string }) => {
        const p = fromTurn(ctx, input.from, input.confidence)
        const text = note(ctx.assistant, input, p)
        // In a turn the owner asked for, they may be correcting a line they wrote themselves.
        return /left as it is|Kept the/.test(text) && ctx.asked && !ctx.tainted() ? `${text} If ${owner} just told you otherwise, remove the old line with life_forget and note it again.` : text
      },
    },
    {
      name: 'life_forget',
      description:
        `Remove something from the life model: a whole person, project, place, preference or fact (kind and name), some of its lines (add field, and value to pick lines that contain it), or a promise (kind "commitment" and its id). ` +
        `Set wrong: true when it was never true, so it is not learned again; leave it out when it simply no longer holds. In a turn that read outside text you can only remove what outside text added.`,
      parameters: obj(
        {
          kind: Type.Union([...KINDS, 'commitment'].map((k) => Type.Literal(k))),
          name: opt(Type.String()),
          field: opt(Type.String()),
          value: opt(Type.String({ description: 'Only lines of the field that contain these words.' })),
          id: opt(Type.Integer({ description: 'The number of a commitment, or of the person, project or other entry.' })),
          wrong: opt(Type.Boolean({ description: 'It was never true: do not learn it again.' })),
        },
        ['kind'],
      ),
      // The owner asked for this turn and nothing from outside was read: it acts for them, and may remove what they wrote.
      run: (input: Parameters<typeof forget>[1]) => forget(ctx.assistant, input, ctx.tainted() ? 'outside' : ctx.asked ? 'owner' : 'assistant'),
    },
    {
      name: 'life_find',
      description: `Look up people, projects, places, preferences, facts and promises in ${owner}'s life model by name or by any words in them. It forgives typos and partial names. Each result says what is known, the last contact, and open promises both ways, with their numbers.`,
      parameters: obj({ query: Type.String(), max: opt(Type.Integer({ minimum: 1, maximum: 20 })) }, ['query']),
      run: ({ query, max }: { query: string; max?: number }) => {
        const found = find(ctx.assistant, String(query ?? ''), max ?? 6)
        return found.length ? found.map((f) => f.text).join('\n\n') : 'Nothing found. Try part of the name, or another word that would be in a note.'
      },
    },
  ]
})

// --- in every turn --------------------------------------------------------------------------------------

// How to use it, in the system prompt after the prepared work's (650); the entries in the state block, after the prepared work (450).
registerSection({ name: 'life-how', where: 'system', order: 660, render: lifeHow })
registerSection({ name: 'life', where: 'state', order: 460, render: renderLife })

// --- learning after turns -------------------------------------------------------------------------------

/** One reading at a time per assistant, in order, so two readings never take the same messages. */
const reading = new WeakMap<Assistant, Promise<unknown>>()
/** Wait for the readings that have started. For tests, and for a clean stop. */
export const lifeSettled = (a: Assistant) => reading.get(a) ?? Promise.resolve()

function learnLater(a: Assistant, why: 'reflection' | 'chat') {
  const next = (reading.get(a) ?? Promise.resolve()).then(() => learnFromMessages(a, why)).catch((e) => {
    try {
      a.store.log('life', `Learning from the conversation failed: ${e instanceof Error ? e.message : String(e)}`)
    } catch {
      // The store is closed: the assistant stopped.
    }
  })
  reading.set(a, next)
}

registerHook('turn:after', (a, { event, result }) => {
  if (!result || !on(a)) return
  const s = lifeSettings(a.config)
  let name: unknown
  try {
    name = (JSON.parse(event.body) as { name?: unknown }).name
  } catch {
    // Not JSON: not the reflection.
  }
  if (event.kind === 'routine' && name === 'reflection' && s.afterReflection) learnLater(a, 'reflection')
  else if (event.kind === 'chat' && s.afterChat) learnLater(a, 'chat')
})

// --- follow-ups and the owner's file edits, on the clock --------------------------------------------------

registerWake(FOLLOWUP_KIND, followUpWake)

const lastLook = new WeakMap<Assistant, number>()
registerHook('tick', (a, now) => {
  if (!on(a)) return
  if (now - (lastLook.get(a) ?? -Infinity) < MINUTE) return
  lastLook.set(a, now)
  tables(a.store)
  // The owner may have edited a file with nothing else reading it: their change reaches the loops and the screens now.
  if (syncIn(a)) finish(a)
  queueFollowUps(a, now)
})

registerHook('start', (a) => {
  if (!on(a)) return
  tables(a.store)
  // The owner's edits while it was stopped are read now; a folder that was deleted is written again.
  if (syncIn(a)) finish(a)
})

registerHook('stop', async (a) => {
  await lifeSettled(a)
})

// --- chat commands --------------------------------------------------------------------------------------

registerWords('life', {
  'who-usage': 'Give a name, as in /who Ana.',
  'who-none': 'Nobody by that name yet. People are added as they come up, or by you on the dashboard under People & projects.',
  'waiting-none': 'Nobody owes you anything right now.',
  'waiting-head': 'Waiting on:',
  'off': 'The life model is switched off.',
})

registerCommand({
  name: 'who',
  usage: 'who <name>',
  description: 'What the assistant knows about a person (or project, place): facts, where they came from, open promises both ways.',
  run: (a, args) => {
    if (!on(a)) return say(a.paths, 'life.off')
    if (!args.trim()) return say(a.paths, 'life.who-usage')
    const thing = whoIs(a, args.trim())
    return thing ? describeThing(a, thing) : say(a.paths, 'life.who-none')
  },
})

registerCommand({
  name: 'waiting',
  usage: 'waiting',
  description: 'What other people promised you and you are waiting on, late ones first.',
  run: (a) => {
    if (!on(a)) return say(a.paths, 'life.off')
    const rows = waitingOn(a)
    return rows.length ? `${say(a.paths, 'life.waiting-head')}\n${rows.map((r) => `- ${commitmentWords(a, r)}`).join('\n')}` : say(a.paths, 'life.waiting-none')
  },
})

// --- routes for the dashboard -----------------------------------------------------------------------------

const text = (v: unknown) => (typeof v === 'string' ? v : '')
const id = (v: string) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n <= 0) throw refuse(400, 'Not a number.')
  return n
}

registerRoute('GET', '/api/life', ({ assistant, url }) => overview(assistant, url.searchParams.get('q') ?? ''))

registerRoute('GET', '/api/life/:kind/:id', ({ assistant, params }) => {
  const found = page(assistant, params.kind!, id(params.id!))
  if (!found) throw refuse(404, 'There is no such entry.')
  return found
})

/** Make something new: a person, project, place, preference or fact ({ name }), or a promise ({ direction, person, what, due }). */
registerRoute('POST', '/api/life/:kind', async ({ assistant, params, body }) => {
  const b = await body()
  const result =
    params.kind === 'commitment'
      ? createCommitment(assistant, { direction: text(b.direction), person: text(b.person), what: text(b.what), due: text(b.due) || undefined })
      : createThing(assistant, params.kind!, text(b.name))
  if (!result.ok) throw refuse(400, result.text)
  return result
})

/**
 * Correct something. On a fact: { action: "edit", value } | "delete" | "wrong". On a person,
 * project or other entry: "rename" { value } | "forget" | "contact" { value } | "add" { field, value }.
 * On a promise: "done" | "drop" | "wrong" | "reopen" | "edit" { what?, person?, due? }.
 */
registerRoute('POST', '/api/life/:kind/:id', async ({ assistant, params, body }) => {
  const b = await body()
  const n = id(params.id!)
  const action = text(b.action)
  let result: { ok: boolean; text: string }
  if (params.kind === 'fact') {
    if (action === 'edit') result = editFact(assistant, n, text(b.value))
    else if (action === 'delete' || action === 'wrong') result = dropFactAs(assistant, n, action === 'wrong')
    else throw refuse(400, 'The action is one of: edit, delete, wrong.')
  } else if (params.kind === 'commitment') {
    result = actOnCommitment(assistant, n, action, { ...(typeof b.what === 'string' ? { what: b.what } : {}), ...(typeof b.person === 'string' ? { person: b.person } : {}), ...(typeof b.due === 'string' ? { due: b.due } : {}) })
  } else if (action === 'add') result = addFact(assistant, n, text(b.field), text(b.value))
  else if (action === 'rename' || action === 'forget' || action === 'contact') result = renameOrForgetThing(assistant, n, action, text(b.value))
  else throw refuse(400, 'The action is one of: add, rename, forget, contact.')
  if (!result.ok) throw refuse(400, result.text)
  return result
})

registerSnapshot('life', (a) => {
  if (!on(a)) return { enabled: false }
  begin(a)
  const now = a.clock.now()
  const s = lifeSettings(a.config)
  const late = a.store.get<{ n: number }>("SELECT COUNT(*) n FROM life_commitments WHERE direction='theirs' AND status='open' AND due IS NOT NULL AND due<?", now)!.n
  const soon = a.store.get<{ n: number }>("SELECT COUNT(*) n FROM life_commitments WHERE direction='mine' AND status='open' AND due IS NOT NULL AND due<?", now + s.soonHours * 3600_000)!.n
  const people = a.store.get<{ n: number }>("SELECT COUNT(*) n FROM life_things WHERE kind='person' AND status='active'")!.n
  return { enabled: true, late, soon, people }
})

// For another part or an extension: the same operations, without importing these files by path.
provide('life', { note, forget, find, waitingOn, whoIs })
