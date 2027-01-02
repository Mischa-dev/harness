// The plan for the day. A timer (schedule.ts) wakes the assistant early in the owner's day with
// the facts gathered by code (facts.ts) and the words in prompts/plan.md. The model ranks what
// matters and hands the list to the plan_today tool, which checks it, keeps it as today's plan,
// and sends it as one message through the usual notify rules. The Today block on the Now view
// draws the same row, and the owner ticks items off there (or the model does with plan_done).
//
// Why a tool and not a notify: the plan is data. The Today block, the note for tomorrow, the
// weekly review and the exam all read the ranked list, and the message is written from it the
// same way every day, so it is never sent twice and a second version the same day only updates.
//
// To change the words of the message: the "chief.plan-*" keys in a words.json. To change what
// the model is told: prompts/plan.md. To change the limits: settings.chief.plan.

import { Type } from 'typebox'
import type { Assistant, Plan as TurnPlan } from '../assistant.ts'
import { localDay, localStamp, nextDayStart } from '../clock.ts'
import type { EventRow } from '../store.ts'
import { fill, readPrompt } from '../home.ts'
import { promptValues } from '../prompt.ts'
import type { ToolContext } from '../registry.ts'
import { registerWords } from '../words.ts'
import { dayName, dayStart, gather, hasCalendar, render } from './facts.ts'
import { chiefSettings } from './settings.ts'
import { planOf, savePlan, setItems, settled, tables, type Block, type MailRow, type PlanItem } from './store.ts'

registerWords('chief', {
  'plan-head': { text: 'Plan for {{day}}:', note: 'The first line of the daily plan message. {{day}} is like "Tuesday 15 Dec".' },
  'plan-blocks': { text: 'Time blocks: {{blocks}}.', note: 'The line with suggested time blocks, when a calendar is there.' },
  'plan-mine': { text: 'I will do myself: {{mine}}.', note: 'The line on what the assistant does itself today.' },
  'plan-fyi': { text: 'FYI since the last plan: {{count}} mail(s): {{subjects}}.', note: 'The closing line that summarises mail sorted as FYI.' },
  'plan-none': 'No plan yet today.',
  'plan-done': { text: 'Marked done: {{items}}.', note: 'After items of the plan were ticked off.' },
})

const word = (a: Assistant, key: string, values: Record<string, string | number> = {}) => a.say(`chief.${key}`, values)
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length
const oneLine = (text: string) => String(text ?? '').replace(/\s+/g, ' ').trim()

/** Today's local day for this assistant. */
export const today = (a: Assistant) => localDay(a.clock.now(), a.config.timezone)

/** The FYI mail not yet summarised in a plan. */
function unsummarised(a: Assistant): MailRow[] {
  return tables(a.store).all<MailRow>("SELECT * FROM chief_mail WHERE verdict='fyi' AND planned IS NULL ORDER BY at")
}

/** The message the owner gets, written from the plan the same way every day. */
export function planMessage(a: Assistant, plan: { items: PlanItem[]; blocks: Block[]; mine: string[]; note?: string }, fyi: MailRow[]): string {
  const lines = [word(a, 'plan-head', { day: dayName(a.clock.now(), a.config.timezone) })]
  plan.items.forEach((item, i) => lines.push(`${i + 1}. ${oneLine(item.title)}${item.at ? ` (${item.at})` : ''}${item.why ? `: ${oneLine(item.why)}` : ''}`))
  if (plan.blocks.length) lines.push(word(a, 'plan-blocks', { blocks: plan.blocks.map((b) => `${b.from}${b.to ? `-${b.to}` : ''} ${oneLine(b.what)}`).join('; ') }))
  if (plan.mine.length) lines.push(word(a, 'plan-mine', { mine: plan.mine.map(oneLine).join('; ') }))
  if (plan.note?.trim()) lines.push(oneLine(plan.note))
  if (fyi.length) lines.push(word(a, 'plan-fyi', { count: fyi.length, subjects: fyi.slice(0, 5).map((m) => `"${oneLine(m.subject)}"`).join(', ') + (fyi.length > 5 ? ', and more' : '') }))
  return lines.join('\n')
}

/** The wake for the plan: the facts and what to do with them. */
export function planWake(a: Assistant, _event: EventRow, body: { asked?: boolean }): TurnPlan {
  const s = chiefSettings(a.config)
  if (!s.enabled || !s.plan.enabled) return { prompt: '', skip: 'The daily plan is switched off.' }
  const day = today(a)
  const made = planOf(a.store, day)
  if (made?.sent && !body.asked) return { prompt: '', skip: `Today's plan already went out at ${localStamp(made.sent, a.config.timezone).slice(-5)}.` }
  const now = a.clock.now()
  const sections = gather(a, { kind: 'plan', from: dayStart(now, a.config.timezone), to: nextDayStart(now, a.config.timezone), day })
  const calendar = hasCalendar(sections, a.config)
  const values = Object.assign(promptValues(a.config, a.paths), {
    day: dayName(now, a.config.timezone),
    facts: render(sections),
    items: String(s.plan.items),
    words: String(s.plan.words),
    mine: String(s.plan.mine),
    blocks: calendar && s.plan.blocks ? 'Add time blocks for the hours the calendar leaves free, for the top items only.' : 'Leave out time blocks: there is no calendar to place them in.',
    again: made?.sent ? 'A plan for today already went out. Make a new one only if something above changed it; the tool will update the Today block without sending it again.' : '',
  })
  return { prompt: fill(readPrompt(a.paths, 'plan.md'), values), unasked: !body.asked, asked: !!body.asked }
}

const ItemSchema = Type.Object(
  {
    title: Type.String({ description: 'What to do, in a few words.' }),
    why: Type.String({ description: 'Why it ranks here, in one short sentence.' }),
    at: Type.Optional(Type.String({ description: 'A time of day when it is tied to one, HH:MM.' })),
    ref: Type.Optional(Type.String({ description: 'The tag of the fact it comes from, such as "loop 3" or "mail 7".' })),
  },
  { additionalProperties: false },
)

/** plan_today and plan_done. Offered while the plan is switched on. */
export function planTools(ctx: ToolContext) {
  const a = ctx.assistant
  const s = chiefSettings(ctx.config)
  if (!s.enabled || !s.plan.enabled) return undefined
  return [
    {
      name: 'plan_today',
      description: `Set today's plan: the ranked list of what matters most for ${ctx.config.owner} today, most important first, each with why. The first call of the day sends it as one message; a later call updates the Today block without sending again. At most ${s.plan.items} items and ${s.plan.words} words in all.`,
      parameters: Type.Object(
        {
          items: Type.Array(ItemSchema, { minItems: 1 }),
          blocks: Type.Optional(Type.Array(Type.Object({ from: Type.String(), to: Type.Optional(Type.String()), what: Type.String() }, { additionalProperties: false }), { description: 'Time blocks, only when a calendar shows free hours.' })),
          mine: Type.Optional(Type.Array(Type.String(), { description: 'What you will do yourself today, one short line each.' })),
          note: Type.Optional(Type.String({ description: 'One more line, only if it matters.' })),
        },
        { additionalProperties: false },
      ) as unknown as Record<string, unknown>,
      run: (input: { items: PlanItem[]; blocks?: Block[]; mine?: string[]; note?: string }) => {
        const items = (input.items ?? []).map((i) => ({ title: oneLine(i.title), why: oneLine(i.why), ...(i.at ? { at: oneLine(i.at) } : {}), ...(i.ref ? { ref: oneLine(i.ref) } : {}) })).filter((i) => i.title)
        if (!items.length) throw Error('Give at least one item.')
        if (items.length > s.plan.items) throw Error(`That is ${items.length} items; the plan holds at most ${s.plan.items}. Keep the ones that matter most.`)
        const mine = (input.mine ?? []).map(oneLine).filter(Boolean)
        if (mine.length > s.plan.mine) throw Error(`List at most ${s.plan.mine} things you will do yourself.`)
        const blocks = s.plan.blocks ? (input.blocks ?? []).filter((b) => b && b.from && b.what) : []
        const day = today(a)
        const before = planOf(a.store, day)
        // Ticks the owner already made stay on items that are still in the list.
        const kept = items.map((i) => ({ ...i, done: !!before?.items.find((b) => b.title.toLowerCase() === i.title.toLowerCase())?.done }))
        const fyi = s.plan.fyi && !before?.sent ? unsummarised(a) : []
        const text = planMessage(a, { items: kept, blocks, mine, note: input.note }, fyi)
        const count = words(text)
        if (count > s.plan.words) throw Error(`That plan is ${count} words; the limit is ${s.plan.words}. Shorten the reasons, or drop the last items.`)
        const now = ctx.clock.now()
        if (before?.sent) {
          savePlan(a.store, { day, made: now, items: kept, blocks, mine, note: input.note ?? '', sent: before.sent, event: ctx.event })
          ctx.changed('chief')
          return `Today's plan is updated. It already went out at ${localStamp(before.sent, ctx.config.timezone).slice(-5)}, so it was not sent again; the Today block shows this version.`
        }
        savePlan(a.store, { day, made: now, items: kept, blocks, mine, note: input.note ?? '', sent: now, event: ctx.event })
        // What the plan listed or summarised is not listed again tomorrow.
        tables(a.store).run("UPDATE chief_mail SET planned=? WHERE planned IS NULL AND verdict IN ('you','reply')", day)
        for (const m of fyi) tables(a.store).run('UPDATE chief_mail SET planned=? WHERE id=?', day, m.id)
        ctx.changed('chief')
        return `Today's plan is kept. ${ctx.deliver(text, 'normal')}`
      },
    },
    {
      name: 'plan_done',
      description: 'Tick items of today\'s plan off as done, by their number in the list (1 is the first). Set undo to put a tick back.',
      parameters: Type.Object({ items: Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1 }), undo: Type.Optional(Type.Boolean()) }, { additionalProperties: false }) as unknown as Record<string, unknown>,
      run: (input: { items: number[]; undo?: boolean }) => {
        const result = markDone(a, input.items, !input.undo)
        if (!result.ok) throw Error(result.text)
        return result.text
      },
    },
  ]
}

/** Tick items off (or back on) by number. Used by the tool, the route and the Today block. */
export function markDone(a: Assistant, numbers: number[], done: boolean): { ok: boolean; text: string } {
  const day = today(a)
  const plan = planOf(a.store, day)
  if (!plan) return { ok: false, text: word(a, 'plan-none') }
  const wrong = numbers.filter((n) => !Number.isInteger(n) || n < 1 || n > plan.items.length)
  if (wrong.length) return { ok: false, text: `Today's plan has ${plan.items.length} items; there is no item ${wrong.join(', ')}.` }
  const items = plan.items.map((item, i) => (numbers.includes(i + 1) ? { ...item, done } : item))
  setItems(a.store, day, items)
  a.changed('chief')
  return { ok: true, text: word(a, 'plan-done', { items: numbers.map((n) => `${n}. ${items[n - 1]!.title}`).join('; ') }) }
}

/**
 * The morning brief, when it runs after the plan went out, is told what the plan said, so the
 * two messages do not say the same things. Only a line is added: its own words stay in charge.
 */
export function beforeTurn(a: Assistant, turn: { event: EventRow; plan: TurnPlan; body: any }) {
  if (turn.event.kind !== 'routine' || turn.body?.name !== 'morning') return
  const s = chiefSettings(a.config)
  if (!s.enabled || !s.plan.enabled || !s.plan.withMorning) return
  const plan = planOf(a.store, today(a))
  if (!plan?.sent) return
  turn.plan.prompt += `\n\nToday's plan already went out at ${localStamp(plan.sent, a.config.timezone).slice(-5)}, with these items:\n${plan.items.map((i, n) => `${n + 1}. ${i.title}`).join('\n')}\nDo not repeat them. Say only what is new since then, or send nothing.`
}

/** What the Today block draws: today's plan with its ticks, and when the next one comes. */
export function todayView(a: Assistant, next: number | null) {
  const plan = planOf(a.store, today(a))
  const s = chiefSettings(a.config)
  return {
    on: s.enabled && s.plan.enabled,
    day: today(a),
    title: dayName(a.clock.now(), a.config.timezone),
    next,
    plan: plan ? { made: plan.made, sent: plan.sent, items: settled(a.store, plan.items).map((i, n) => ({ n: n + 1, ...i, done: !!i.done })), blocks: plan.blocks, mine: plan.mine, note: plan.note, revision: plan.revision } : null,
  }
}
