// The note for tomorrow. At the end of the day the assistant looks at today's plan (what got
// ticked off and what did not), the loops, and what is due tomorrow, and writes a short note
// with the tomorrow_note tool: what rolls forward and what to do first. The next plan starts
// from it ("Carried from yesterday" in its facts), and it is kept in state/tomorrow.md too.
//
// It rides along with the evening reflection when that routine is on (the reflection's turn is
// told to write it too, in the words of prompts/tomorrow.md), so there is one turn at the end of
// the day, not two. When the reflection is off, or settings.chief.tomorrow.withReflection is
// false, it runs on its own timer (settings.chief.tomorrow.cron). It is sent to the owner only
// when settings.chief.tomorrow.send is on; otherwise it only feeds the next plan.

import { join } from 'node:path'
import { Type } from 'typebox'
import type { Assistant, Plan as TurnPlan } from '../assistant.ts'
import { DAY, localStamp, nextDayStart } from '../clock.ts'
import { fill, readPrompt, writeAtomic } from '../home.ts'
import { promptValues } from '../prompt.ts'
import type { ToolContext } from '../registry.ts'
import type { EventRow } from '../store.ts'
import { registerWords } from '../words.ts'
import { gather, render } from './facts.ts'
import { today } from './plan.ts'
import { isChief } from './review.ts'
import { chiefSettings } from './settings.ts'
import { noteOf, saveNote, type Carry } from './store.ts'

registerWords('chief', {
  'tomorrow-head': { text: 'For tomorrow:', note: 'The first line of the note for tomorrow, when it is sent.' },
  'tomorrow-first': 'First: {{first}}',
})

/** The evening reflection carries the note in this home right now. */
export function withReflection(a: Assistant): boolean {
  const s = chiefSettings(a.config)
  const r = a.config.routines.reflection
  return s.tomorrow.withReflection && !!r?.enabled && r.minInitiative <= a.initiativeOf(r.lane)
}

/** The words that ask for the note, filled with the facts. Used by its own turn and by the reflection's. */
function askText(a: Assistant): string {
  const s = chiefSettings(a.config)
  const now = a.clock.now()
  const tz = a.config.timezone
  // "Tomorrow" is the next local day: what is due in it, and what today's plan left.
  const start = nextDayStart(now, tz)
  const values = Object.assign(promptValues(a.config, a.paths), { facts: render(gather(a, { kind: 'tomorrow', from: start, to: start + DAY, day: today(a) })), items: String(s.tomorrow.items) })
  return fill(readPrompt(a.paths, 'tomorrow.md'), values)
}

export function tomorrowWake(a: Assistant, _event: EventRow, body: { asked?: boolean }): TurnPlan {
  const s = chiefSettings(a.config)
  if (!s.enabled || !s.tomorrow.enabled) return { prompt: '', skip: 'The note for tomorrow is switched off.' }
  if (noteOf(a.store, today(a)) && !body.asked) return { prompt: '', skip: 'Today\'s note for tomorrow is already written.' }
  return { prompt: askText(a), unasked: !body.asked, asked: !!body.asked }
}

/** The reflection's turn is also asked for the note, when it carries it. Only text is added. */
export function beforeTurn(a: Assistant, turn: { event: EventRow; plan: TurnPlan; body: any }) {
  if (turn.event.kind !== 'routine' || turn.body?.name !== 'reflection') return
  const s = chiefSettings(a.config)
  if (!s.enabled || !s.tomorrow.enabled || !withReflection(a) || noteOf(a.store, today(a))) return
  turn.plan.prompt += `\n\n# One more thing\n\n${askText(a)}`
}

/** tomorrow_note: offered in its own turn and in the reflection's. */
export function tomorrowTool(ctx: ToolContext) {
  const s = chiefSettings(ctx.config)
  if (!s.enabled || !s.tomorrow.enabled) return undefined
  if (!isChief(ctx, 'tomorrow') && !isRoutine(ctx, 'reflection')) return undefined
  const a = ctx.assistant
  return {
    name: 'tomorrow_note',
    description: `Write the note for tomorrow: what rolls forward from today, and the one thing to do first. At most ${s.tomorrow.items} items. Tomorrow's plan starts from it.`,
    parameters: Type.Object(
      {
        carry: Type.Array(Type.Object({ title: Type.String(), why: Type.Optional(Type.String()) }, { additionalProperties: false }), { description: 'Unfinished items that roll forward.' }),
        first: Type.Optional(Type.String({ description: 'The one thing to do first tomorrow.' })),
      },
      { additionalProperties: false },
    ) as unknown as Record<string, unknown>,
    run: (input: { carry: Carry[]; first?: string }) => {
      const carry = (input.carry ?? []).map((c) => ({ title: String(c.title ?? '').replace(/\s+/g, ' ').trim(), ...(c.why ? { why: String(c.why).replace(/\s+/g, ' ').trim() } : {}) })).filter((c) => c.title)
      if (carry.length > s.tomorrow.items) throw Error(`That is ${carry.length} items; carry at most ${s.tomorrow.items}. Keep the ones that matter.`)
      const first = String(input.first ?? '').replace(/\s+/g, ' ').trim()
      const day = today(a)
      const before = noteOf(a.store, day)
      const now = ctx.clock.now()
      const text = [a.say('chief.tomorrow-head'), ...(first ? [a.say('chief.tomorrow-first', { first })] : []), ...carry.map((c) => `- ${c.title}${c.why ? `: ${c.why}` : ''}`)].join('\n')
      const send = s.tomorrow.send && !before?.sent
      saveNote(a.store, { day, made: now, carry, first, sent: send ? now : null }, ctx.event)
      writeAtomic(join(ctx.paths.state, 'tomorrow.md'), `# For tomorrow (written ${localStamp(now, ctx.config.timezone)})\n\n${text.split('\n').slice(1).join('\n') || '(Nothing rolls forward.)'}\n`)
      ctx.changed('chief')
      return `The note for tomorrow is kept${before ? ' (it replaces the one written earlier today)' : ''}.${send ? ` ${ctx.deliver(text, 'normal')}` : ''}`
    },
  }
}

function isRoutine(ctx: ToolContext, name: string): boolean {
  if (ctx.event === null) return false
  const row = ctx.store.get<EventRow>('SELECT * FROM events WHERE id=?', ctx.event)
  return row?.kind === 'routine' && (JSON.parse(row.body) as { name?: string }).name === name
}
