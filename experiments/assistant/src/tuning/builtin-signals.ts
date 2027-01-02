// The signals that ship with tuning. Each looks at one kind of thing the owner did, and when
// the numbers say so, suggests one change, with those numbers in its reason. Each has its
// thresholds as settings (settings.tuning.signal.<name>) and can be switched off there.
// signals.ts says how a signal is registered and when they run; docs/tuning.md lists these.
//
// A signal suggests; it never decides. Its suggestion goes through every check a proposal
// from the model goes through, and nothing changes until the owner presses Apply.

import { DAY, HOUR, localDay, zoned } from '../clock.ts'
import { settingsOf, settingsPartsList } from '../registry.ts'
import { registerWords, say } from '../words.ts'
import type { ProposalInput } from './changes.ts'
import { registerSignal, type SignalContext } from './signals.ts'

registerWords('tuning', {
  'title-initiative-down': 'Do less unasked: initiative {{from}} to {{to}}',
  'title-initiative-up': 'Do more unasked: initiative {{from}} to {{to}}',
  'title-fewer-ideas': 'Fewer ideas waiting at once: {{from}} to {{to}}',
  'why-ideas-declined': 'Of the {{n}} ideas you answered in the last {{days}} days, you said no or less like this to {{no}} ({{pct}}%).',
  'why-ideas-accepted': 'Of the {{n}} ideas you answered in the last {{days}} days, you said do it to {{yes}} ({{pct}}%).',
  'title-routine-weekly': 'Run the {{name}} routine once a week',
  'title-routine-off': 'Switch off the {{name}} routine',
  'why-routine-unanswered': 'Over the last {{weeks}} weeks the {{name}} routine sent you {{count}} messages, and you answered none of them within {{hours}} hours.',
  'title-quiet-hours': 'Hold unprompted messages from {{from}} to {{to}}',
  'why-quiet-hours': 'In the last {{days}} days, {{count}} messages I sent you unasked between {{from}} and {{to}} got no answer within {{hours}} hours, while you did answer at other times of day.',
  'title-allow-rule': 'Let {{rule}} run without asking',
  'why-allow-rule': 'You approved {{rule}} {{count}} times in a row in the last {{days}} days and never said no.',
  'title-more-messages': 'Allow {{to}} unprompted messages a day instead of {{from}}',
  'why-more-messages': 'On {{hit}} of the last {{days}} days the limit of {{from}} unprompted messages was reached, so later messages waited until the next day.',
  'title-more-unasked': 'Allow {{to}} turns of unasked work a day instead of {{from}}',
  'why-more-unasked': 'On {{hit}} of the last {{days}} days the limit of {{from}} turns of unasked work was reached, so later work waited or was skipped.',
  'title-prepare-fewer': 'Prepare fewer things ahead: at most {{to}} waiting',
  'title-prepare-off': 'Stop preparing work ahead',
  'why-prepared-dismissed': 'You dismissed {{dismissed}} of the {{n}} prepared items you closed in the last {{days}} days ({{pct}}%).',
  'title-prepared-digest': 'Tell you about prepared work in the next message',
  'title-prepare-more': 'Prepare more things ahead: at most {{to}} waiting',
  'why-prepared-used': 'You used {{used}} of the {{n}} prepared items you closed in the last {{days}} days as they stood, without editing them ({{pct}}%).',
})

const pct = (part: number, whole: number) => Math.round((100 * part) / whole)
const words = (ctx: SignalContext, key: string, values: Record<string, string | number> = {}) => say(ctx.assistant.paths, `tuning.${key}`, values)
const first = (ctx: SignalContext, choices: ProposalInput[]) => choices.find((c) => !ctx.blocked(c))
const hm = (h: number) => `${String(h % 24).padStart(2, '0')}:00`
/** Whether the owner wrote anything in the hours after a moment. */
const answered = (ctx: SignalContext, at: number, hours: number) => !!ctx.store.get("SELECT id FROM messages WHERE role='user' AND created>? AND created<=? LIMIT 1", at, at + hours * HOUR)

// --- ideas: how the owner judged what was pitched ---------------------------------------------------

function ideaAnswers(ctx: SignalContext, days: number) {
  const rows = ctx.store.all<{ status: string }>("SELECT status FROM pitches WHERE decided>=? AND status IN ('accepted','later','declined','less')", ctx.now - days * DAY)
  return { n: rows.length, no: rows.filter((r) => r.status === 'declined' || r.status === 'less').length, yes: rows.filter((r) => r.status === 'accepted').length }
}

registerSignal({
  name: 'ideas-declined',
  description: 'Most ideas lately were answered "no" or "less like this": suggests a lower initiative, or fewer ideas waiting at once.',
  settings: {
    days: { default: 14, min: 1, max: 365, description: 'How many days back it looks.' },
    minAnswered: { default: 5, min: 1, max: 500, description: 'Fewest answered ideas before it says anything.' },
    share: { default: 0.7, min: 0.5, max: 1, description: 'The share of "no" and "less like this" (0.5 to 1) at or above which it suggests doing less.' },
  },
  run: (ctx) => {
    const { days, minAnswered, share } = ctx.settings as { days: number; minAnswered: number; share: number }
    const { n, no } = ideaAnswers(ctx, days)
    if (n < minAnswered || no / n < share) return undefined
    const why = words(ctx, 'why-ideas-declined', { n, no, days, pct: pct(no, n) })
    const level = ctx.config.initiative
    const most = ctx.config.pitches.maxOpen
    const fewer = Math.max(1, Math.floor(most / 2))
    return first(ctx, [
      ...(level > 1 ? [{ kind: 'setting' as const, path: 'initiative', value: level - 1, title: words(ctx, 'title-initiative-down', { from: level, to: level - 1 }), why }] : []),
      ...(fewer < most ? [{ kind: 'setting' as const, path: 'pitches.maxOpen', value: fewer, title: words(ctx, 'title-fewer-ideas', { from: most, to: fewer }), why }] : []),
    ])
  },
})

registerSignal({
  name: 'ideas-accepted',
  description: 'Nearly every idea lately was answered "do it": suggests a higher initiative.',
  settings: {
    days: { default: 30, min: 1, max: 365, description: 'How many days back it looks.' },
    minAnswered: { default: 8, min: 1, max: 500, description: 'Fewest answered ideas before it says anything.' },
    share: { default: 0.9, min: 0.5, max: 1, description: 'The share of "do it" (0.5 to 1) at or above which it suggests doing more.' },
    highest: { default: 3, min: 2, max: 4, description: 'The highest initiative it will ever suggest.' },
  },
  run: (ctx) => {
    const { days, minAnswered, share, highest } = ctx.settings as { days: number; minAnswered: number; share: number; highest: number }
    const { n, yes } = ideaAnswers(ctx, days)
    const level = ctx.config.initiative
    if (n < minAnswered || yes / n < share || level >= highest) return undefined
    return first(ctx, [{ kind: 'setting', path: 'initiative', value: level + 1, title: words(ctx, 'title-initiative-up', { from: level, to: level + 1 }), why: words(ctx, 'why-ideas-accepted', { n, yes, days, pct: pct(yes, n) }) }])
  },
})

// --- routines nobody reads ---------------------------------------------------------------------------

registerSignal({
  name: 'routine-unanswered',
  description: 'A routine whose messages have gone unanswered for weeks: suggests running it once a week, or switching it off.',
  settings: {
    weeks: { default: 3, min: 1, max: 26, description: 'How many weeks back it looks.' },
    minMessages: { default: 6, min: 1, max: 1000, description: 'Fewest messages from the routine in that time before it says anything.' },
    answerHours: { default: 12, min: 1, max: 168, description: 'A message counts as answered when you wrote anything within this many hours after it.' },
  },
  run: (ctx) => {
    const { weeks, minMessages, answerHours } = ctx.settings as { weeks: number; minMessages: number; answerHours: number }
    const since = ctx.now - weeks * 7 * DAY
    const rows = ctx.store.all<{ created: number; name: string }>(
      "SELECT m.created, json_extract(e.body,'$.name') name FROM messages m JOIN events e ON e.id=m.event WHERE e.kind='routine' AND m.role IN ('assistant','note') AND m.created>=? ORDER BY m.created",
      since,
    )
    const byName = new Map<string, number[]>()
    for (const r of rows) if (typeof r.name === 'string') byName.set(r.name, [...(byName.get(r.name) ?? []), r.created])
    const quiet = [...byName.entries()]
      .filter(([name, times]) => ctx.config.routines[name]?.enabled && times.length >= minMessages)
      // "For weeks": the first of them is at least half the window old, so a routine added last week is left alone.
      .filter(([, times]) => times[0]! <= ctx.now - (weeks * 7 * DAY) / 2)
      .filter(([, times]) => times.every((at) => !answered(ctx, at, answerHours)))
      .sort((x, y) => y[1].length - x[1].length)
    for (const [name, times] of quiet) {
      const why = words(ctx, 'why-routine-unanswered', { name, weeks, count: times.length, hours: answerHours })
      const routine = ctx.config.routines[name]!
      const fields = routine.cron?.trim().split(/\s+/) ?? []
      const [mi, h] = [fields[0]?.split(',')[0], fields[1]?.split(',')[0]]
      const daily = fields.length === 5 && /^\d+$/.test(mi ?? '') && /^\d+$/.test(h ?? '') && fields[2] === '*' && fields[3] === '*' && fields[4] === '*'
      const choice = first(ctx, [
        ...(daily ? [{ kind: 'routine' as const, name, action: 'change' as const, routine: { cron: `${mi} ${h} * * 1` }, title: words(ctx, 'title-routine-weekly', { name }), why }] : []),
        { kind: 'routine', name, action: 'off', title: words(ctx, 'title-routine-off', { name }), why },
      ])
      if (choice) return choice
    }
    return undefined
  },
})

// --- hours in which the owner never answers -------------------------------------------------------------

/** Whether a quiet-hours window covers the start of this hour. */
function quietAt(window: [string, string] | null, hour: number): boolean {
  if (!window) return false
  const m = (t: string) => {
    const [h, mi] = t.split(':').map(Number)
    return h! * 60 + mi!
  }
  const [from, to] = [m(window[0]), m(window[1])]
  const at = hour * 60
  return from <= to ? at >= from && at < to : at >= from || at < to
}

registerSignal({
  name: 'quiet-hours',
  description: 'Unprompted messages that arrive in a span of hours when you never answer: suggests quiet hours that cover it.',
  settings: {
    days: { default: 21, min: 1, max: 365, description: 'How many days back it looks.' },
    minMessages: { default: 5, min: 1, max: 1000, description: 'Fewest unanswered messages in those hours, outside the quiet hours you have, before it says anything.' },
    answerHours: { default: 3, min: 1, max: 48, description: 'A message counts as answered when you wrote anything within this many hours after it.' },
  },
  run: (ctx) => {
    const { days, minMessages, answerHours } = ctx.settings as { days: number; minMessages: number; answerHours: number }
    const tz = ctx.config.timezone
    const sent = ctx.store.all<{ created: number }>("SELECT created FROM messages WHERE role IN ('assistant','note') AND channel IN ('notify','error') AND created>=? ORDER BY created", ctx.now - days * DAY)
    const total = new Array<number>(24).fill(0)
    const yes = new Array<number>(24).fill(0)
    for (const { created } of sent) {
      const h = zoned(created, tz).h
      total[h]!++
      if (answered(ctx, created, answerHours)) yes[h]!++
    }
    // Only about timing: an owner who answers nothing at any hour needs something else than quiet hours.
    if (!yes.some((n) => n > 0)) return undefined
    const window = ctx.config.quietHours as [string, string] | null
    const quiet = Array.from({ length: 24 }, (_, h) => quietAt(window, h))
    const covered = Array.from({ length: 24 }, (_, h) => quiet[h] || (total[h]! > 0 && yes[h] === 0))
    if (covered.every(Boolean) || !covered.some(Boolean)) return undefined
    // Runs of covered hours around the clock, each from the hour after an uncovered one.
    const start = covered.findIndex((c, h) => !c && covered[(h + 1) % 24])
    const runs: number[][] = []
    for (let k = 1; k <= 24; k++) {
      const h = (start + k) % 24
      if (!covered[h]) continue
      if (!covered[(h + 23) % 24] || !runs.length) runs.push([])
      runs[runs.length - 1]!.push(h)
    }
    const gain = (run: number[]) => run.filter((h) => !quiet[h]).reduce((n, h) => n + total[h]!, 0)
    // With quiet hours already set, only a span that grows them is one window; otherwise the span with the most unanswered messages.
    const run = window ? runs.find((r) => r.some((h) => quiet[h])) : runs.sort((x, y) => gain(y) - gain(x))[0]
    if (!run || gain(run) < minMessages) return undefined
    const from = window && quiet[run[0]!] ? window[0] : hm(run[0]!)
    const to = window && quiet[run[run.length - 1]!] ? window[1] : hm(run[run.length - 1]! + 1)
    const loud = run.filter((h) => !quiet[h])
    return first(ctx, [
      {
        kind: 'setting',
        path: 'quietHours',
        value: [from, to],
        title: words(ctx, 'title-quiet-hours', { from, to }),
        why: words(ctx, 'why-quiet-hours', { days, count: gain(run), from: hm(loud[0]!), to: hm(loud[loud.length - 1]! + 1), hours: answerHours }),
      },
    ])
  },
})

// --- the same yes, again and again ----------------------------------------------------------------------

/** Kinds the rules name for what they will not learn: a command too complex to read, a secret, the assistant's own files. */
const NEVER_LEARNED = /\((complex|secret|protected|unreadable|empty)\)$|^Bash$/

registerSignal({
  name: 'approvals-repeated',
  description: 'The same kind of call approved many times in a row, more than "always allow" already offers: suggests a rule that lets it run without asking.',
  settings: {
    inARow: { default: 10, min: 2, max: 1000, description: 'How many yeses in a row, with no no in between.' },
    days: { default: 30, min: 1, max: 365, description: 'How many days back it looks.' },
  },
  run: (ctx) => {
    const { inARow, days } = ctx.settings as { inARow: number; days: number }
    // A yes given in a turn that had read outside content says nothing about calls in other turns.
    const rows = ctx.store.all<{ kind: string; status: string }>("SELECT kind, status FROM approvals WHERE created>=? AND tainted=0 AND status IN ('approved','used','declined') ORDER BY id", ctx.now - days * DAY)
    const streak = new Map<string, number>()
    for (const r of rows) streak.set(r.kind, r.status === 'declined' ? 0 : (streak.get(r.kind) ?? 0) + 1)
    const policy = ctx.assistant.policy()
    const named = new Set([...policy.allow, ...policy.learned, ...policy.alwaysAsk, ...policy.deny])
    const best = [...streak.entries()].filter(([kind, n]) => n >= inARow && !named.has(kind) && !NEVER_LEARNED.test(kind)).sort((x, y) => y[1] - x[1])
    for (const [rule, count] of best) {
      const choice = first(ctx, [{ kind: 'rule', list: 'allow', op: 'add', rule, title: words(ctx, 'title-allow-rule', { rule }), why: words(ctx, 'why-allow-rule', { rule, count, days }) }])
      if (choice) return choice
    }
    return undefined
  },
})

// --- a daily limit reached day after day ----------------------------------------------------------------

registerSignal({
  name: 'limit-hit',
  description: 'The daily limit on unprompted messages or on unasked work was reached day after day: suggests raising it.',
  settings: {
    days: { default: 7, min: 2, max: 60, description: 'How many days back it looks (today is not counted).' },
    minDays: { default: 4, min: 1, max: 60, description: 'On how many of those days the limit must have been reached.' },
    raiseBy: { default: 50, min: 10, max: 400, description: 'How much higher to suggest, in percent.' },
  },
  run: (ctx) => {
    const { days, minDays, raiseBy } = ctx.settings as { days: number; minDays: number; raiseBy: number }
    const tz = ctx.config.timezone
    const past = Array.from({ length: days }, (_, i) => localDay(ctx.now - (i + 1) * DAY, tz))
    const limits = [
      { setting: 'notifyPerDay', counter: 'notified:', title: 'title-more-messages', why: 'why-more-messages' },
      { setting: 'unaskedTurnsPerDay', counter: 'unasked:', title: 'title-more-unasked', why: 'why-more-unasked' },
    ] as const
    for (const l of limits) {
      const from = ctx.config.limits[l.setting]
      if (from <= 0) continue
      const hit = past.filter((day) => Number(ctx.store.kv(`${l.counter}${day}`) ?? 0) >= from).length
      if (hit < minDays) continue
      const to = Math.max(from + 1, Math.ceil(from * (1 + raiseBy / 100)))
      const choice = first(ctx, [{ kind: 'setting', path: `limits.${l.setting}`, value: to, title: words(ctx, l.title, { from, to }), why: words(ctx, l.why, { hit, days, from }) }])
      if (choice) return choice
    }
    return undefined
  },
})

// --- prepared work: thrown away, or used as it stood ----------------------------------------------------

registerSignal({
  name: 'prepared-use',
  description: 'Prepared items mostly dismissed (suggests preparing fewer) or mostly used as they stood (suggests hearing about them sooner, or more of them).',
  settings: {
    days: { default: 30, min: 1, max: 365, description: 'How many days back it looks.' },
    minClosed: { default: 6, min: 1, max: 1000, description: 'Fewest closed items before it says anything.' },
    dismissed: { default: 0.7, min: 0.5, max: 1, description: 'The share of dismissed items (0.5 to 1) at or above which it suggests preparing fewer.' },
    used: { default: 0.8, min: 0.5, max: 1, description: 'The share of items used as they stood (0.5 to 1) at or above which it suggests more.' },
  },
  run: (ctx) => {
    // Only when prepared work is part of this assistant and has its table.
    if (!settingsPartsList().some(([name]) => name === 'prepared')) return undefined
    if (!ctx.store.get("SELECT name FROM sqlite_master WHERE type='table' AND name='prepared'")) return undefined
    const { days, minClosed, dismissed: dismissedShare, used: usedShare } = ctx.settings as { days: number; minClosed: number; dismissed: number; used: number }
    const row = ctx.store.get<{ dismissed: number; done: number; used: number }>(
      "SELECT COALESCE(SUM(status='dismissed'),0) dismissed, COALESCE(SUM(status='done'),0) done, COALESCE(SUM(status='done' AND closed_reason LIKE 'you said do it%' AND owner_draft IS NULL),0) used FROM prepared WHERE closed>=?",
      ctx.now - days * DAY,
    )!
    const n = row.dismissed + row.done
    if (n < minClosed) return undefined
    const settings = settingsOf<{ enabled?: boolean; maxOpen?: number; notify?: string }>(ctx.config, 'prepared')
    const most = typeof settings.maxOpen === 'number' ? settings.maxOpen : 10
    if (row.dismissed / n >= dismissedShare) {
      const why = words(ctx, 'why-prepared-dismissed', { dismissed: row.dismissed, n, days, pct: pct(row.dismissed, n) })
      const fewer = Math.max(1, Math.floor(most / 2))
      return first(ctx, [
        ...(fewer < most ? [{ kind: 'setting' as const, path: 'settings.prepared.maxOpen', value: fewer, title: words(ctx, 'title-prepare-fewer', { to: fewer }), why }] : []),
        { kind: 'setting', path: 'settings.prepared.enabled', value: false, title: words(ctx, 'title-prepare-off'), why },
      ])
    }
    if (row.used / n >= usedShare) {
      const why = words(ctx, 'why-prepared-used', { used: row.used, n, days, pct: pct(row.used, n) })
      const more = Math.min(100, Math.ceil(most * 1.5))
      return first(ctx, [
        ...(settings.notify === 'none' ? [{ kind: 'setting' as const, path: 'settings.prepared.notify', value: 'digest', title: words(ctx, 'title-prepared-digest'), why }] : []),
        ...(more > most ? [{ kind: 'setting' as const, path: 'settings.prepared.maxOpen', value: more, title: words(ctx, 'title-prepare-more', { to: more }), why }] : []),
      ])
    }
    return undefined
  },
})
