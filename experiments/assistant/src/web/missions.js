// What the Missions view shows, worked out without the page: a mission's status in words, its
// progress through the milestones, when it moves next, which buttons it gets, its plan as a
// timeline and its log as lines. view-missions.js draws these; test/missions.test.ts checks
// them in Node, so nothing here may touch the DOM.
//
// A new status or log kind needs a line in STATUS or LOG_KINDS; a new button needs a line in
// actionsFor and the matching action on the server (POST /api/missions/:id/:action).

import { plural, when } from './format.js'

/** Each status: the word shown, and the tag colour (plain, accent, ok, warn, danger). */
export const STATUS = {
  planning: { word: 'Planning', tone: 'accent' },
  active: { word: 'Active', tone: 'ok' },
  waiting: { word: 'Waiting on someone', tone: 'warn' },
  blocked: { word: 'Blocked', tone: 'danger' },
  done: { word: 'Done', tone: 'plain' },
  dropped: { word: 'Dropped', tone: 'plain' },
}

/** Each kind of log line: the word shown before it, and whether it stands out. */
export const LOG_KINDS = {
  started: { word: 'Started' },
  planned: { word: 'Plan' },
  step: { word: 'Step' },
  checkpoint: { word: 'Told you', strong: true },
  milestone: { word: 'Milestone', strong: true },
  failed: { word: 'Failed', tone: 'danger' },
  waiting: { word: 'Waiting' },
  blocked: { word: 'Blocked', tone: 'danger', strong: true },
  crew: { word: 'Crew' },
  limit: { word: 'Limit', tone: 'warn' },
  paused: { word: 'Paused' },
  resumed: { word: 'Resumed' },
  note: { word: 'Note' },
  done: { word: 'Done', strong: true },
  dropped: { word: 'Dropped' },
}

export const isOpen = (m) => ['planning', 'active', 'waiting', 'blocked'].includes(m.status)

/** The status tag: the word and its colour. Paused shows on top of the status it keeps. */
export function statusOf(m) {
  const base = STATUS[m.status] ?? { word: m.status, tone: 'plain' }
  if (m.paused && isOpen(m)) return { word: `Paused · ${base.word.toLowerCase()}`, tone: 'warn' }
  if (m.working) return { word: 'Working on a step', tone: 'accent' }
  return base
}

/** How far it is: milestones reached of all, as numbers, a share from 0 to 1, and in words. */
export function progressOf(m) {
  const total = m.milestones?.length ?? 0
  const done = (m.milestones ?? []).filter((x) => x.state === 'done').length
  const share = m.status === 'done' ? 1 : total ? done / total : 0
  const label = total ? `${done} of ${plural(total, 'milestone')}` : m.status === 'done' ? 'Done' : 'No plan yet'
  return { done, total, share, label }
}

/** A time inside a sentence: "tomorrow, 9:00", not "Tomorrow, 9:00". */
const inSentence = (ts, now, tz) => when(ts, now, tz).replace(/^(Yesterday|Tomorrow)/, (word) => word.toLowerCase())

/** One line on when it moves next, or why it does not. */
export function nextText(m, now, tz) {
  if (m.status === 'done') return m.finished ? `Finished ${inSentence(m.finished, now, tz)}` : 'Finished'
  if (m.status === 'dropped') return m.finished ? `Dropped ${inSentence(m.finished, now, tz)}` : 'Dropped'
  if (m.working) return 'Working on a step now'
  if (m.paused) return 'Paused: it waits until you resume it'
  if (m.status === 'blocked') return 'Blocked: it waits for you'
  if (m.queued) return 'Next step about to run'
  if (!m.nextWake) return 'No next step set'
  const at = m.nextWake <= now ? 'shortly' : inSentence(m.nextWake, now, tz)
  if (m.status === 'waiting') return `Waiting on ${m.waitingOn || 'someone'} · follows up ${at}`
  return `Next step ${at}`
}

/**
 * The buttons a mission gets, in the order they are drawn. `primary` is the one thing most
 * likely wanted; `sure` is the second word of a button that asks once more.
 */
export function actionsFor(m) {
  if (!isOpen(m)) return []
  const list = []
  if (!m.working) list.push({ id: 'now', label: 'Do the next step now', icon: 'play', primary: m.status === 'blocked' || !!m.paused })
  if (m.paused || m.status === 'blocked') list.push({ id: 'resume', label: 'Resume', icon: 'refresh', primary: !list.some((a) => a.primary) })
  else list.push({ id: 'pause', label: 'Pause', icon: 'pause' })
  list.push({ id: 'drop', label: 'Drop', icon: 'trash', sure: 'Drop it?', danger: true })
  return list
}

/** The plan as a timeline: each milestone with its number, and the first one not reached marked as current. */
export function timeline(m) {
  const list = m.milestones ?? []
  const current = isOpen(m) ? list.findIndex((x) => x.state !== 'done') : -1
  return list.map((x, i) => ({ n: i + 1, title: x.title, check: x.check, steps: x.steps ?? [], state: x.state, doneAt: x.doneAt ?? null, current: i === current }))
}

/** A log line as it is drawn. */
export function logLine(entry) {
  const kind = LOG_KINDS[entry.kind] ?? { word: entry.kind }
  return { word: kind.word, tone: kind.tone ?? '', strong: !!kind.strong, text: entry.text, evidence: entry.evidence ?? '', event: entry.event ?? null, at: entry.at, outside: !!entry.outside }
}

/** The order of the list: what needs you, then what is moving soonest, then what is finished, newest first. */
export function sortMissions(list) {
  const rank = (m) => (m.status === 'blocked' ? 0 : m.working ? 1 : isOpen(m) && !m.paused ? 2 : isOpen(m) ? 3 : 4)
  return [...list].sort((a, b) => rank(a) - rank(b) || (isOpen(a) ? (a.nextWake ?? Infinity) - (b.nextWake ?? Infinity) : (b.finished ?? 0) - (a.finished ?? 0)) || b.id - a.id)
}

/** The line under the heading: how many are open and how much of today's allowance is used. */
export function summaryText(missions, limits) {
  const open = missions.filter(isOpen).length
  const blocked = missions.filter((m) => m.status === 'blocked').length
  const parts = [`${plural(open, 'open mission')} of at most ${limits.maxActive}`]
  if (blocked) parts.push(`${blocked} blocked`)
  parts.push(limits.turnsPerDay > 0 ? `${limits.turnsToday} of ${limits.turnsPerDay} mission turns used today` : 'missions move only when you ask')
  return parts.join(' · ')
}

/** A crew in one line: its mode, its members and how it stands. */
export function crewText(crew) {
  const members = [...new Set(crew.turns.map((t) => t.role))].join(', ')
  const rounds = crew.mode === 'review' ? ` · round ${Math.max(1, ...crew.turns.map((t) => t.round))} of ${crew.rounds}` : ''
  const state = crew.status === 'running' ? `${crew.turns.filter((t) => t.status === 'queued').length} working` : crew.status === 'done' ? 'finished' : crew.status
  return `${crew.mode[0].toUpperCase()}${crew.mode.slice(1)} · ${members}${rounds} · ${state}`
}
