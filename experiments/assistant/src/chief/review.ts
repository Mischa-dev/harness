// The weekly review. Once a week (settings.chief.review.cron, Friday 16:00 by default) the
// assistant is shown the week, gathered by code: the loops closed, the ones that slipped, what
// waits on other people, the decisions made on cards, each day's plan and how far it got, and
// how the mail was sorted. The words are prompts/week.md. The model writes the review with the
// weekly_review tool, which keeps it as a file under state/<folder>/ (one per week, a second
// call that week rewrites it) and sends a short summary once.
//
// When the home has its own weekly review routine (the chief-of-staff preset brings one, with
// prompts/weekly-review.md), that routine does the job and this one stays out of its way.

import { join } from 'node:path'
import { Type } from 'typebox'
import type { Assistant, Plan as TurnPlan } from '../assistant.ts'
import { DAY, localDay, localStamp, zoned } from '../clock.ts'
import { fill, readPrompt, writeAtomic } from '../home.ts'
import { OUTSIDE_LINE, promptValues } from '../prompt.ts'
import type { ToolContext } from '../registry.ts'
import type { EventRow, LoopRow, PitchRow, QuestionRow } from '../store.ts'
import { dayStart, gather, render, waitsOnOthers } from './facts.ts'
import { mailSince } from './inbox.ts'
import { chiefSettings } from './settings.ts'
import { recentPlans } from './store.ts'
import { registerWords } from '../words.ts'

registerWords('chief', {
  'review-head': { text: 'Week {{week}} in review:', note: 'The first line of the weekly review message.' },
})

/** "2026-W51": the ISO week a moment falls in, in the owner's timezone. */
export function weekOf(ts: number, tz: string): string {
  const z = zoned(ts, tz)
  // The Thursday of this week decides the year and the number (ISO 8601).
  const thursday = new Date(Date.UTC(z.y, z.mo - 1, z.d - ((z.dow + 6) % 7) + 3))
  const year = thursday.getUTCFullYear()
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY / 7) + 1
  return `${year}-W${String(week).padStart(2, '0')}`
}

/** The home has a routine of its own that writes a weekly review. */
export function ownWeekly(a: Assistant): string | undefined {
  return Object.entries(a.config.routines).find(([, r]) => r.enabled && r.prompt === 'weekly-review.md')?.[0]
}

const short = (ts: number, tz: string) => localStamp(ts, tz).replace(/^(\w+) \d{4}-\d{2}-\d{2} /, '$1 ')

/** The week as the model reads it. */
function weekFacts(a: Assistant): string {
  const { store, config } = a
  const tz = config.timezone
  const now = a.clock.now()
  const since = dayStart(now - 6 * DAY, tz)
  const mark = (t: number) => (t ? `${OUTSIDE_LINE} ` : '')
  const closed = store.all<LoopRow>("SELECT * FROM loops WHERE status!='open' AND closed>=? ORDER BY closed", since)
  const open = store.all<LoopRow>("SELECT * FROM loops WHERE status='open' ORDER BY due IS NULL, due")
  const ideas = store.all<PitchRow>("SELECT * FROM pitches WHERE decided>=? AND status!='proposed' ORDER BY decided", since)
  const answers = store.all<QuestionRow>("SELECT * FROM questions WHERE decided>=? AND status='answered' ORDER BY decided", since)
  const plans = recentPlans(store, 7).filter((p) => p.day >= localDay(since, tz)).reverse()
  const mail = mailSince(a, since)
  const count = (v: string) => mail.filter((m) => m.verdict === v).length
  const sections: [string, string[]][] = [
    ['Done this week (loops closed)', closed.filter((l) => l.status === 'done').map((l) => `[loop ${l.id}] ${mark(l.tainted)}${l.title}${l.outcome ? `: ${l.outcome}` : ''} (${short(l.closed!, tz)})`)],
    ['Dropped this week', closed.filter((l) => l.status === 'dropped').map((l) => `[loop ${l.id}] ${mark(l.tainted)}${l.title}${l.outcome ? `: ${l.outcome}` : ''}`)],
    ['Slipped (open and past due)', open.filter((l) => l.due !== null && l.due < now).map((l) => `[loop ${l.id}] ${mark(l.tainted)}${l.title} (was due ${short(l.due!, tz)})`)],
    ['Waiting on others', open.filter(waitsOnOthers).map((l) => `[loop ${l.id}] ${mark(l.tainted)}${l.title}${l.due ? ` (due ${short(l.due, tz)})` : ''}`)],
    ['Decisions made on cards', [...ideas.map((p) => `[idea ${p.id}] "${p.title}": ${p.status}${p.note ? ` (${p.note})` : ''}`), ...answers.map((q) => `[question ${q.id}] ${q.question} Answer: ${q.answer}`)]],
    ['Each day\'s plan', plans.map((p) => `${p.day}: ${p.items.map((i) => `${i.done ? '[done]' : '[open]'} ${i.title}`).join('; ')}`)],
    ['Mail sorted', mail.length ? [`${mail.length} mails: ${count('you')} needed you, ${count('reply')} got a drafted reply, ${count('fyi')} FYI, ${count('ignore')} ignored.`] : []],
  ]
  const still = gather(a, { kind: 'review', from: since, to: now + 7 * DAY, day: localDay(now, tz) }).filter((s) => !['Late', 'Due today'].includes(s.heading))
  return [sections.filter(([, lines]) => lines.length).map(([heading, lines]) => `## ${heading}\n${lines.map((l) => `- ${l}`).join('\n')}`).join('\n\n'), still.length ? render(still) : ''].filter(Boolean).join('\n\n') || '(A quiet week: nothing was closed, opened or decided.)'
}

export function reviewWake(a: Assistant, _event: EventRow, body: { asked?: boolean }): TurnPlan {
  const s = chiefSettings(a.config)
  if (!s.enabled || !s.review.enabled) return { prompt: '', skip: 'The weekly review is switched off.' }
  const own = ownWeekly(a)
  if (own && !body.asked) return { prompt: '', skip: `The "${own}" routine writes the weekly review in this home.` }
  const week = weekOf(a.clock.now(), a.config.timezone)
  if (a.store.kv(`chief:review:${week}`) && !body.asked) return { prompt: '', skip: `This week's review (${week}) is already written.` }
  const values = Object.assign(promptValues(a.config, a.paths), { week, facts: weekFacts(a), words: String(s.review.words), file: join(a.paths.state, s.review.folder, `${week}.md`) })
  return { prompt: fill(readPrompt(a.paths, 'week.md'), values), unasked: !body.asked, asked: !!body.asked }
}

const list = (title: string, lines: string[] | undefined) => (lines?.length ? `## ${title}\n\n${lines.map((l) => `- ${String(l).replace(/\s+/g, ' ').trim()}`).join('\n')}\n` : '')

/** weekly_review: offered only in the review's own turn. */
export function reviewTool(ctx: ToolContext) {
  const s = chiefSettings(ctx.config)
  if (!s.enabled || !s.review.enabled || !isChief(ctx, 'review')) return undefined
  const a = ctx.assistant
  return {
    name: 'weekly_review',
    description: `Write this week's review and send ${ctx.config.owner} its summary. The review is kept as a file; the summary is one message of at most ${s.review.words} words, sent once a week.`,
    parameters: Type.Object(
      {
        done: Type.Array(Type.String(), { description: 'What got done.' }),
        slipped: Type.Array(Type.String(), { description: 'What slipped, and why when you know.' }),
        waiting: Type.Array(Type.String(), { description: 'What waits on other people, and since when.' }),
        decisions: Type.Array(Type.String(), { description: 'Decisions made this week.' }),
        next: Type.Array(Type.String(), { description: 'What you suggest for next week, most important first.' }),
        summary: Type.String({ description: `The message: what matters most, in at most ${s.review.words} words.` }),
      },
      { additionalProperties: false },
    ) as unknown as Record<string, unknown>,
    run: (input: { done: string[]; slipped: string[]; waiting: string[]; decisions: string[]; next: string[]; summary: string }) => {
      const summary = String(input.summary ?? '').trim()
      if (!summary) throw Error('Give the summary.')
      const count = summary.split(/\s+/).length
      if (count > s.review.words) throw Error(`The summary is ${count} words; the limit is ${s.review.words}.`)
      const now = ctx.clock.now()
      const week = weekOf(now, ctx.config.timezone)
      const file = join(ctx.paths.state, s.review.folder, `${week}.md`)
      const text = [`# Week ${week}`, '', `Written ${localStamp(now, ctx.config.timezone)}.`, '', summary, '', list('Done', input.done), list('Slipped', input.slipped), list('Waiting on others', input.waiting), list('Decisions', input.decisions), list('Suggested for next week', input.next)].filter((part) => part !== '').join('\n')
      writeAtomic(file, `${text.trim()}\n`)
      const key = `chief:review:${week}`
      const sent = a.store.kv(key)
      ctx.changed('chief')
      if (sent) return `The review for ${week} is rewritten at ${file}. Its summary went out before, so it was not sent again.`
      a.store.setKv(key, String(now))
      return `The review for ${week} is written at ${file}. ${ctx.deliver(`${a.say('chief.review-head', { week })}\n${summary}`, 'normal')}`
    },
  }
}

/** True when this tool call belongs to one of the chief's own turns of this kind. */
export function isChief(ctx: ToolContext, name: string): boolean {
  if (ctx.event === null) return false
  const row = ctx.store.get<EventRow>('SELECT * FROM events WHERE id=?', ctx.event)
  return row?.kind === 'chief' && (JSON.parse(row.body) as { name?: string }).name === name
}

/** The newest review on file, for the dashboard. */
export function latestReview(a: Assistant): { week: string; at: number } | null {
  const row = a.store.get<{ key: string; value: string }>("SELECT key, value FROM kv WHERE key LIKE 'chief:review:%' ORDER BY key DESC LIMIT 1")
  return row ? { week: row.key.slice('chief:review:'.length), at: +row.value } : null
}
