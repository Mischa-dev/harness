// What the owner sees and presses: the Today block's data (in the state, as parts.chief), the
// routes behind it, and the chat commands "/plan" and "/inbox". None of these calls a model.
//
//   GET  /api/chief              today's plan, the next runs, recent sorting, what it learnt, the last review
//   POST /api/chief/plan/:n      { done } tick item n of today's plan off, or back on
//   POST /api/chief/run/:job     run the plan, the review or the note now (job: plan, review, tomorrow)

import type { Assistant } from '../assistant.ts'
import { DAY } from '../clock.ts'
import { refuse, type Command, type RouteHandler } from '../registry.ts'
import { registerWords } from '../words.ts'
import { forget, mailSince, prefsText } from './inbox.ts'
import { markDone, planMessage, today, todayView } from './plan.ts'
import { latestReview } from './review.ts'
import { JOBS, nextRuns, runNow, type Job } from './schedule.ts'
import { noteOf, planOf, tables, type PrefRow } from './store.ts'

registerWords('chief', {
  'run-started': { text: 'On it (#{{id}}).', note: 'After "/plan now" or a press of "Plan now".' },
  'plan-usage': '/plan shows today\'s plan. "/plan now" makes one now, "/plan done 2" ticks item 2 off.',
})

export function snapshot(a: Assistant) {
  return { ...todayView(a, nextRuns(a).plan), needsYou: tables(a.store).get<{ n: number }>("SELECT COUNT(*) n FROM chief_mail WHERE verdict='you' AND planned IS NULL")!.n }
}

export const stateRoute: RouteHandler = ({ assistant: a }) => {
  const since = a.clock.now() - 3 * DAY
  return {
    today: todayView(a, nextRuns(a).plan),
    next: nextRuns(a),
    tomorrow: noteOf(a.store, today(a)) ?? null,
    review: latestReview(a),
    mail: mailSince(a, since).map((m) => ({ id: m.id, at: m.at, from: m.sender, subject: m.subject, topic: m.topic, verdict: m.verdict, why: m.why, urgent: !!m.urgent, changed: m.changed })),
    prefs: tables(a.store).all<PrefRow>('SELECT * FROM chief_prefs ORDER BY updated DESC LIMIT 50'),
  }
}

export const doneRoute: RouteHandler = async ({ assistant: a, params, body }) => {
  const n = Number(params.n)
  const input = await body()
  const result = markDone(a, [n], input.done !== false)
  if (!result.ok) throw refuse(404, result.text)
  return result
}

export const runRoute: RouteHandler = ({ assistant: a, params }) => {
  const job = params.job as Job
  if (!JOBS.includes(job)) throw refuse(404, `There is nothing called "${params.job}" to run. Use ${JOBS.join(', ')}.`)
  const id = runNow(a, job)
  return { ok: true, id, text: a.say('chief.run-started', { id }) }
}

export const planCommand: Command = {
  name: 'plan',
  usage: 'plan [now | done <n>]',
  description: 'Show today\'s plan, make one now, or tick an item off.',
  run: (a, args) => {
    const [verb, n] = args.trim().split(/\s+/)
    if (verb === 'now') return a.say('chief.run-started', { id: runNow(a, 'plan') })
    if (verb === 'done') return markDone(a, [Number(n)], true).text
    if (verb) return a.say('chief.plan-usage')
    const plan = planOf(a.store, today(a))
    return plan ? planMessage(a, plan, []) + (plan.items.some((i) => i.done) ? `\n\nDone: ${plan.items.flatMap((i, k) => (i.done ? [String(k + 1)] : [])).join(', ')}.` : '') : a.say('chief.plan-none')
  },
}

export const inboxCommand: Command = {
  name: 'inbox',
  usage: 'inbox [forget <sender or topic>]',
  description: 'What it learnt about which mail gets a drafted reply, and a way to take one back.',
  run: (a, args) => {
    const [verb, ...rest] = args.trim().split(/\s+/)
    if (verb === 'forget' && rest.length) {
      const value = rest.join(' ')
      return a.say(forget(a, value) ? 'chief.inbox-forgot' : 'chief.inbox-unknown', { value })
    }
    return prefsText(a) || a.say('chief.inbox-none')
  },
}
