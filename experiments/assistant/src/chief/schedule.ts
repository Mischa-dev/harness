// The chief of staff's timer. Every tick it looks at the three jobs that run on a clock (the
// plan, the weekly review, the note for tomorrow), and queues a "chief" event for one that has
// come due, by the same rules routines follow: not while the owner is away or routines are
// paused, not over the limits for unasked work, not in quiet hours, not while the last one of
// the same job is still waiting or running. Triage has no timer: it runs when mail arrives.
//
// The next run of each job is kept in the store (kv "chief:<job>:next"), so a restart neither
// skips nor repeats one, and is worked out again when its cron line is edited.

import type { Assistant } from '../assistant.ts'
import { HOUR, nextCron } from '../clock.ts'
import { away } from '../limits.ts'
import { ownWeekly } from './review.ts'
import { chiefSettings } from './settings.ts'
import { withReflection } from './tomorrow.ts'

export const JOBS = ['plan', 'review', 'tomorrow'] as const
export type Job = (typeof JOBS)[number]
/** What each job is called where its turns are listed (the activity log, What it did, Work). */
export const TITLES: Record<Job, string> = { plan: 'daily plan', review: 'weekly review', tomorrow: 'note for tomorrow' }

/** Why a job that came due is not run now: a reason to log, '' to skip without a word, or undefined to run it. */
function skipWhy(a: Assistant, job: Job, now: number): string | undefined {
  if (away(a)) return ''
  if (+(a.store.kv('routines:paused-until') ?? 0) > now) return 'paused after repeated failures'
  if (a.draining) return 'draining'
  if (a.quiet(now)) return 'quiet hours'
  // The review belongs to the home's own weekly routine when it has one; the note rides with the reflection when that is on.
  if (job === 'review' && ownWeekly(a)) return ''
  if (job === 'tomorrow' && withReflection(a)) return ''
  const over = a.overBudget()
  if (over) return over
  if (a.store.get("SELECT id FROM events WHERE kind='chief' AND status IN ('queued','running') AND json_extract(body,'$.name')=?", job)) return 'the last one is still going'
  return undefined
}

/** The next time each job runs, for the dashboard. */
export function nextRuns(a: Assistant): Record<Job, number | null> {
  const s = chiefSettings(a.config)
  const on = (job: Job) => s.enabled && s[job].enabled
  return Object.fromEntries(JOBS.map((job) => [job, on(job) ? +(a.store.kv(`chief:${job}:next`) ?? 0) || null : null])) as Record<Job, number | null>
}

/** The timer: queue each job that has come due. */
export function tick(a: Assistant, now: number) {
  const s = chiefSettings(a.config)
  if (!s.enabled) return
  for (const job of JOBS) {
    if (!s[job].enabled) continue
    const key = `chief:${job}:next`
    const cron = s[job].cron
    // A first look, or an edited time, sets the next run from now. Nothing runs for a time that passed before it was known.
    if (a.store.kv(`chief:${job}:shape`) !== cron || a.store.kv(key) === undefined) {
      a.store.setKv(`chief:${job}:shape`, cron)
      a.store.setKv(key, String(nextCron(cron, a.config.timezone, now)))
      continue
    }
    const due = +a.store.kv(key)!
    if (now < due) continue
    const why = skipWhy(a, job, now)
    // A plan or review that falls in quiet hours (when the owner's quiet hours end later than its time) waits for them to end, the same day.
    if (why === 'quiet hours' && job !== 'tomorrow' && now - due < 12 * HOUR) continue
    a.store.setKv(key, String(nextCron(cron, a.config.timezone, now)))
    if (why === undefined) a.enqueue('chief', s.lane, { name: job, title: TITLES[job] })
    else if (why) a.store.log('skipped', `The ${TITLES[job]}: ${why}.`)
  }
}

/** Run one now, because the owner asked (a button, "/plan now"): it skips nothing and counts as asked. */
export function runNow(a: Assistant, job: Job): number {
  return a.enqueue('chief', chiefSettings(a.config).lane, { name: job, title: TITLES[job], asked: true })
}
