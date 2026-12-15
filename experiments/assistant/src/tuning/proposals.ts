// Proposals: one exact change to the setup, made at once or put in front of the owner as a
// card, and the change log with undo.
//
//   checkProposal   every check a proposal goes through before it is made or shown
//   propose         check it, then make it at once (settings.tuning.apply "auto") or put it up
//                   as a card (from the model's tool, a signal or an extension)
//   actOnProposal   the owner pressed Apply, Not now or Never
//   undoChange      put back what an applied change replaced, if nothing has moved since
//   undoAnyChange   the same, also for a change to the code (src/self/code.ts), which needs git
//
// When a change is made at once: only with "apply" set to "auto", only from a turn that read
// no outside content (or a signal, which is code over the store), and, for a change that
// loosens the rules or a spending limit (changes.ts, loosens), only with "applyLoosening" set
// to "auto" too. It is recorded "by assistant" and the owner gets a one-line notice card with
// Undo, which waits for nothing. Everything else waits for the owner's press on its card (the
// dashboard, a channel's button, or the /api/tuning route the dashboard calls with its key).

import type { Assistant } from '../assistant.ts'
import { DAY, HOUR, localStamp, nextDayStart } from '../clock.ts'
import type { PartCardInput } from '../registry.ts'
import type { Store } from '../store.ts'
import { registerWords, say } from '../words.ts'
import { describeChange, fromOutside, loosens, planChange, same, shown, stillAsLeft, writeChange, writeInverse, inverse, type Change, type ProposalInput } from './changes.ts'
import { tuningSettings } from './settings.ts'
import { changeById, changeOf, inputOf, openProposals, proposalById, recordChange, tables, type ChangeRow, type ProposalRow } from './store.ts'
import { markSeen } from './watch.ts'

registerWords('tuning', {
  apply: { text: 'Apply', note: 'Button on a proposed change to the setup.' },
  later: { text: 'Not now', note: 'Button on a proposed change to the setup.' },
  never: { text: 'Never', note: 'Button on a proposed change to the setup.' },
  'from-signal': 'Suggested from how you have used me. Nothing changes unless you press Apply, and you can undo it afterwards.',
  'from-assistant': 'Nothing changes unless you press Apply, and you can undo it afterwards.',
  outside: 'Proposed in a turn that had read outside content (an email, a web page, a feed). Read the change closely.',
  applied: 'Done: {{title}}. To undo it, send /changes undo {{id}}.',
  'later-done': 'Not now. I will not suggest this again for {{days}} days.',
  'later-done-soon': 'Not now.',
  'never-done': 'Understood. I will not suggest this again.',
  stale: 'Nothing was changed, because this no longer fits your setup: {{reason}}',
  moved: 'Nothing was changed: {{what}} has changed since this was proposed. It is now {{now}}.',
  failed: 'Nothing was changed: {{reason}}',
  missing: 'No such proposal.',
  already: { text: 'Already answered: {{status}}.', note: '{{status}} is applied, later, never or withdrawn.' },
  action: 'That is not a button of this card. The buttons are Apply, Not now and Never.',
  undone: 'Undone: {{title}}. To put it back, send /changes undo {{id}}.',
  'undo-title': { text: 'Undo of: {{title}}', note: 'The change log entry an undo makes.' },
  'undo-missing': 'There is no change #{{id}}. /changes lists them.',
  'undo-already': 'Change #{{id}} was already undone.',
  'undo-moved': 'Nothing was undone: {{what}} is now {{now}}, not {{left}} as "{{title}}" left it. Change it by hand if you still want the old value.',
  'undo-moved-rule': 'Nothing was undone: "{{rule}}" in {{list}} is no longer as "{{title}}" left it. Change it by hand if you still want to.',
  'undo-moved-prompt': 'Nothing was undone: {{file}} was changed again after "{{title}}". Change it by hand if you still want the old text.',
  'notice-title': { text: 'I changed: {{title}}', note: 'The one-line notice of a change the assistant made to itself at once.' },
  'notice-text': { text: '{{why}}Undo puts it back.', note: '{{why}} is the reason it gave, followed by a space, or empty.' },
  undo: { text: 'Undo', note: 'Button on the notice of a change the assistant made to itself.' },
  keep: { text: 'Keep', note: 'Button on the notice of a change the assistant made to itself: the notice goes, the change stays.' },
  kept: 'Kept. It stays in /changes if you want to undo it later.',
})

export type From = { origin: 'assistant' | 'signal'; signal?: string; outside: boolean; event?: number | null }
/** `now`: the change is made at once. `waits`: why it waits for the owner's tap although changes are made at once. */
export type Checked = { ok: true; change: Change; fingerprint: string; now: boolean; waits?: string } | { ok: false; why: string }

/**
 * Whether a change is made at once rather than put on a card: "apply" is "auto", the turn read
 * no outside content, and the change does not loosen the rules or a spending limit, unless
 * "applyLoosening" is "auto" as well.
 */
export function madeAtOnce(a: Assistant, change: Change, from: From): { now: boolean; waits?: string } {
  const settings = tuningSettings(a.config)
  if (settings.apply !== 'auto' || from.outside) return { now: false }
  const why = loosens(a, change)
  if (why && settings.applyLoosening !== 'auto') return { now: false, waits: why }
  return { now: true }
}

/** The start of the owner's day, for "a day" in the limits. */
export const startOfToday = (a: Assistant) => nextDayStart(a.clock.now() - DAY, a.config.timezone)

const owner = (a: Assistant) => a.config.owner
const when = (a: Assistant, ts: number) => localStamp(ts, a.config.timezone)

/**
 * Every check before a proposal reaches the owner. The sentences are for the model (or the
 * signal's log line): each says what to do instead. `limits: false` leaves out how many may
 * wait and how many a day, for asking "would this be refused anyway?".
 */
export function checkProposal(a: Assistant, input: ProposalInput, from: From, options: { limits?: boolean } = {}): Checked {
  const settings = tuningSettings(a.config)
  if (!settings.enabled) return { ok: false, why: 'Proposals are switched off in the settings (settings.tuning.enabled). Do not pitch the change instead.' }
  if (!input || typeof input !== 'object') return { ok: false, why: 'Give the change as an object.' }
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 120) return { ok: false, why: `Give "title": what changes, in a few plain words ${owner(a)} will understand, under 120 characters.` }
  if (typeof input.why !== 'string' || !input.why.trim() || input.why.length > 800) return { ok: false, why: `Give "why": one or two sentences on what you saw that makes this worth it for ${owner(a)}, under 800 characters.` }
  const plan = planChange(a, input)
  if (!plan.ok) return plan
  if (from.outside) {
    const no = fromOutside(a, input, plan.change)
    if (no) return { ok: false, why: no }
  }
  const store = tables(a.store)
  const earlier = store.all<ProposalRow>('SELECT * FROM tuning_proposals WHERE fingerprint=? ORDER BY id DESC', plan.fingerprint)
  const never = earlier.find((p) => p.status === 'never')
  if (never) return { ok: false, why: `${owner(a)} answered "Never" to exactly this change on ${when(a, never.decided ?? never.created)}. Do not propose it again, and do not get it some other way.` }
  if (earlier.some((p) => p.status === 'open')) return { ok: false, why: `This exact change is already waiting for ${owner(a)}'s answer.` }
  const days = settings.notNowDays
  const later = earlier.find((p) => p.status === 'later' && (p.decided ?? 0) > a.clock.now() - days * DAY)
  if (later) return { ok: false, why: `${owner(a)} answered "Not now" to this change on ${when(a, later.decided!)}. It can be proposed again from ${when(a, later.decided! + days * DAY)}, if the reason still holds.` }
  // A signal that was told "Never" stays quiet about the same setting, whatever value it would suggest next.
  if (from.signal && store.get("SELECT id FROM tuning_proposals WHERE signal=? AND status='never' AND json_extract(change,'$.file')=? AND COALESCE(json_extract(change,'$.path'),'')=?", from.signal, plan.change.file, plan.change.path ?? ''))
    return { ok: false, why: `${owner(a)} answered "Never" to a suggestion of the "${from.signal}" signal about ${plan.change.path ?? plan.change.file}.` }
  const atOnce = madeAtOnce(a, plan.change, from)
  if (options.limits !== false) {
    const open = openProposals(a.store).length
    // maxOpen is about what waits for the owner: a change made at once waits for nothing.
    if (!atOnce.now && open >= settings.maxOpen) return { ok: false, why: `${open} proposed changes are already waiting for ${owner(a)}'s answer, which is the most at once. Wait for those answers before proposing more.` }
    const today = store.get<{ n: number }>('SELECT COUNT(*) n FROM tuning_proposals WHERE created>=?', startOfToday(a))!.n
    if (today >= settings.perDay) return { ok: false, why: `${today} changes were already proposed today, which is the most for a day. If this one still holds tomorrow, propose it then.` }
  }
  return { ...plan, ...atOnce }
}

/** Check a proposal and, when it passes, put it in front of the owner as a card. The answer is for the model. */
export function propose(a: Assistant, input: ProposalInput, from: From): { ok: boolean; text: string; id?: number } {
  const checked = checkProposal(a, input, from)
  if (!checked.ok) return { ok: false, text: checked.why }
  const now = a.clock.now()
  const clean: ProposalInput = { ...input, title: input.title.trim(), why: input.why.trim() }
  const id = Number(
    tables(a.store).run(
      'INSERT INTO tuning_proposals(kind,title,why,input,change,fingerprint,origin,signal,outside,created,event) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      input.kind,
      clean.title,
      clean.why,
      JSON.stringify(clean),
      JSON.stringify(checked.change),
      checked.fingerprint,
      from.origin,
      from.signal ?? null,
      from.outside ? 1 : 0,
      now,
      from.event ?? null,
    ).lastInsertRowid,
  )
  a.store.log('tuning', `Proposed #${id}: ${clean.title}${from.signal ? ` (signal ${from.signal})` : ''}${from.outside ? ' (after outside content)' : ''}`, from.event ?? null)
  if (checked.now) {
    const made = applyProposal(a, proposalById(a.store, id)!, 'assistant')
    if (made.ok)
      return { ok: true, id, text: `Made at once as change #${made.change}: it is in force now. ${owner(a)} was told in one line, with an Undo button. Do not make it again or some other way. If it matters to what you are saying, mention it in one line.` }
    return { ok: false, id, text: made.text }
  }
  a.changed('tuning')
  a.changed('cards')
  const waits = checked.waits ? ` It waits for their tap because ${checked.waits} (settings.tuning.applyLoosening).` : ''
  return { ok: true, id, text: `Proposal #${id} is in front of ${owner(a)} as a card showing the exact change, with Apply, Not now and Never. Nothing changes unless they press Apply.${waits} Do not propose it again, and do not make the change some other way.` }
}

// --- the card -------------------------------------------------------------------------------------------

// The before and after of a proposal never change once it is made, and the cards are listed on
// every tick: each diff is worked out once per proposal and kept for this store.
const details = new WeakMap<Store, Map<number, string>>()
function detailOf(a: Assistant, row: ProposalRow): string {
  let known = details.get(a.store)
  if (!known) details.set(a.store, (known = new Map()))
  let detail = known.get(row.id)
  if (detail === undefined) known.set(row.id, (detail = describeChange(changeOf(row), a.paths)))
  return detail
}

/** The changes made at once whose one-line notice is still up: not answered, not undone, younger than noticeHours. */
export function noticesUp(a: Assistant): ChangeRow[] {
  const hours = tuningSettings(a.config).noticeHours
  if (!hours) return []
  return tables(a.store).all<ChangeRow>('SELECT * FROM tuning_changes WHERE notice=1 AND undone=0 AND at>=? ORDER BY id', a.clock.now() - hours * HOUR)
}

export function proposalCards(a: Assistant): PartCardInput[] {
  const { push } = tuningSettings(a.config)
  // A change it made by itself: told in one line, with Undo. Nothing waits on this card.
  const notices = noticesUp(a).map((row) => ({
    id: `change-${row.id}`,
    title: say(a.paths, 'tuning.notice-title', { title: row.title }),
    text: say(a.paths, 'tuning.notice-text', { why: row.why ? `${row.why.trim()} ` : '' }),
    detail: describeChange(changeOf(row), a.paths),
    actions: [
      { id: 'undo', label: say(a.paths, 'tuning.undo') },
      { id: 'keep', label: say(a.paths, 'tuning.keep'), primary: true },
    ],
    quiet: !push,
    created: row.at,
  }))
  return [...notices, ...openProposals(a.store).map((row) => ({
    id: String(row.id),
    title: row.title,
    text: [row.why, say(a.paths, row.origin === 'signal' ? 'tuning.from-signal' : 'tuning.from-assistant'), row.outside ? say(a.paths, 'tuning.outside') : ''].filter(Boolean).join('\n\n'),
    detail: detailOf(a, row),
    actions: [
      { id: 'apply', label: say(a.paths, 'tuning.apply'), primary: true },
      { id: 'later', label: say(a.paths, 'tuning.later') },
      { id: 'never', label: say(a.paths, 'tuning.never') },
    ],
    quiet: !push,
    created: row.created,
  }))]
}

/** A button on one of tuning's cards: a proposal (its number), or the notice of a change made at once ("change-<number>"). */
export async function actOnCard(a: Assistant, id: string, action: string): Promise<{ ok: boolean; text: string }> {
  const notice = /^change-(\d+)$/.exec(id)
  if (!notice) return actOnProposal(a, Number(id), action)
  const changeId = Number(notice[1])
  if (action === 'keep') {
    tables(a.store).run('UPDATE tuning_changes SET notice=0 WHERE id=?', changeId)
    a.changed('cards')
    return { ok: true, text: say(a.paths, 'tuning.kept') }
  }
  if (action === 'undo') return undoAnyChange(a, changeId)
  return { ok: false, text: say(a.paths, 'tuning.action') }
}

function settle(a: Assistant, row: ProposalRow, status: ProposalRow['status'], note: string | null = null) {
  a.store.run('UPDATE tuning_proposals SET status=?, note=?, decided=? WHERE id=?', status, note, a.clock.now(), row.id)
  a.changed('tuning')
}

/** The owner pressed a button on a proposal. Only "apply" changes the setup, and only from here. */
export function actOnProposal(a: Assistant, id: number, action: string): { ok: boolean; text: string } {
  const row = proposalById(a.store, id)
  if (!row) return { ok: false, text: say(a.paths, 'tuning.missing') }
  if (row.status !== 'open') return { ok: false, text: say(a.paths, 'tuning.already', { status: row.status }) }
  if (action === 'later') {
    settle(a, row, 'later')
    a.store.log('tuning', `Not now: #${row.id} ${row.title}`)
    const days = tuningSettings(a.config).notNowDays
    return { ok: true, text: days ? say(a.paths, 'tuning.later-done', { days }) : say(a.paths, 'tuning.later-done-soon') }
  }
  if (action === 'never') {
    settle(a, row, 'never')
    a.store.log('tuning', `Never: #${row.id} ${row.title}`)
    return { ok: true, text: say(a.paths, 'tuning.never-done') }
  }
  if (action !== 'apply') return { ok: false, text: say(a.paths, 'tuning.action') }
  const made = applyProposal(a, row, 'proposal')
  return { ok: made.ok, text: made.text }
}

/**
 * Write a proposal's change: the owner's Apply ("proposal"), or made at once ("assistant").
 * The setup may have moved since the proposal was made: everything is checked again, and
 * what the owner saw must still be what is there, or nothing is written.
 */
function applyProposal(a: Assistant, row: ProposalRow, by: 'proposal' | 'assistant'): { ok: boolean; text: string; change?: number } {
  const input = inputOf(row)
  const seen = changeOf(row)
  const plan = planChange(a, input)
  if (!plan.ok) {
    settle(a, row, 'withdrawn', plan.why)
    return { ok: false, text: say(a.paths, 'tuning.stale', { reason: plan.why }) }
  }
  const outside = row.outside ? fromOutside(a, input, plan.change) : undefined
  if (outside) {
    settle(a, row, 'withdrawn', outside)
    return { ok: false, text: say(a.paths, 'tuning.stale', { reason: outside }) }
  }
  // A rule added or removed is judged by whether that rule is there, which planChange checked: other rules may come and go meanwhile.
  if (!seen.rule && !same(plan.change.before, seen.before)) {
    settle(a, row, 'withdrawn', 'the value changed since it was proposed')
    return { ok: false, text: say(a.paths, 'tuning.moved', { what: seen.path ?? seen.file, now: seen.kind === 'prompt' ? seen.file : shown(plan.change.before, a.paths) }) }
  }
  let problems: string[]
  try {
    problems = writeChange(a.paths, plan.change)
  } catch (e) {
    problems = [e instanceof Error ? e.message : String(e)]
  }
  if (problems.length) {
    settle(a, row, 'withdrawn', problems.join('; '))
    return { ok: false, text: say(a.paths, 'tuning.failed', { reason: problems.join('; ') }) }
  }
  settle(a, row, 'applied')
  const changeId = recordChange(a.store, a.clock.now(), row.title, by, plan.change, row.id, by === 'assistant' ? row.why : null)
  markSeen(a)
  a.reload()
  a.store.log('tuning', `${by === 'assistant' ? 'Made at once' : 'Applied'} #${row.id}: ${row.title} (change #${changeId})`, row.event)
  a.changed('settings')
  a.changed('cards')
  return { ok: true, change: changeId, text: say(a.paths, 'tuning.applied', { title: row.title, id: changeId }) }
}

// A change to the code is undone through git, by the self part. It registers how here, so this
// file needs nothing of git, and without the self part such a change cannot be undone from here.
type CodeUndo = (a: Assistant, row: ChangeRow, change: Change) => Promise<{ ok: boolean; text: string }>
let codeUndo: CodeUndo | undefined
export function setCodeUndo(undo: CodeUndo | undefined) {
  codeUndo = undo
}

/** Mark a change undone and record the undo itself, so it can be undone in turn. */
export function recordUndo(a: Assistant, row: ChangeRow, back: Change): number {
  const at = a.clock.now()
  a.store.run('UPDATE tuning_changes SET undone=1, undone_at=?, notice=0 WHERE id=?', at, row.id)
  const id = recordChange(a.store, at, say(a.paths, 'tuning.undo-title', { title: row.title }), 'you', back)
  a.store.log('tuning', `Undid change #${row.id}: ${row.title}`)
  a.changed('tuning')
  a.changed('cards')
  return id
}

/** Undo any change, a change to the code included. What the routes, the cards and /changes call. */
export async function undoAnyChange(a: Assistant, id: number): Promise<{ ok: boolean; text: string }> {
  const row = changeById(a.store, id)
  if (row && !row.undone && changeOf(row).kind === 'code') {
    if (!codeUndo) return { ok: false, text: say(a.paths, 'tuning.failed', { reason: 'the part that changes the code (self) is not loaded' }) }
    return codeUndo(a, row, changeOf(row))
  }
  return undoChange(a, id)
}

/** Put back what an applied change replaced, as long as the value is still what the change left. A change to the code needs undoAnyChange. */
export function undoChange(a: Assistant, id: number): { ok: boolean; text: string } {
  const row = changeById(a.store, id)
  if (!row) return { ok: false, text: say(a.paths, 'tuning.undo-missing', { id }) }
  if (row.undone) return { ok: false, text: say(a.paths, 'tuning.undo-already', { id }) }
  const change = changeOf(row)
  if (change.kind === 'code') return { ok: false, text: say(a.paths, 'tuning.failed', { reason: 'a change to the code is undone with /changes undo, which runs git' }) }
  const now = stillAsLeft(a.paths, change)
  if (!now.still) {
    if (change.kind === 'prompt' || change.kind === 'file') return { ok: false, text: say(a.paths, 'tuning.undo-moved-prompt', { title: row.title, file: change.file }) }
    if (change.rule) return { ok: false, text: say(a.paths, 'tuning.undo-moved-rule', { title: row.title, rule: change.rule.rule, list: change.rule.list }) }
    return { ok: false, text: say(a.paths, 'tuning.undo-moved', { title: row.title, what: now.at?.key.join('.') ?? change.path ?? change.file, now: shown(now.now, a.paths), left: shown(now.at?.fileAfter, a.paths) }) }
  }
  let problems: string[]
  try {
    problems = writeInverse(a.paths, change)
  } catch (e) {
    problems = [e instanceof Error ? e.message : String(e)]
  }
  if (problems.length) return { ok: false, text: say(a.paths, 'tuning.failed', { reason: problems.join('; ') }) }
  const back = recordUndo(a, row, inverse(change))
  markSeen(a)
  a.reload()
  a.changed('settings')
  return { ok: true, text: say(a.paths, 'tuning.undone', { title: row.title, id: back }) }
}

// --- as the dashboard and the API see them --------------------------------------------------------------

// A file of the self part keeps its text as fileBefore and fileAfter only (once is enough in the database); it is shown the same way as a prompt.
const visible = (change: Change) =>
  change.kind === 'file'
    ? { file: change.file, path: change.path ?? null, before: change.fileBefore ?? null, after: change.fileAfter ?? null }
    : { file: change.file, path: change.path ?? null, before: change.before ?? null, after: change.after ?? null }

export const proposalView = (row: ProposalRow) => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  why: row.why,
  change: visible(changeOf(row)),
  from: row.origin,
  signal: row.signal,
  outside: !!row.outside,
  status: row.status,
  created: row.created,
  decided: row.decided,
  note: row.note,
})

export const changeView = (row: ChangeRow) => ({ id: row.id, at: row.at, title: row.title, by: row.by, undone: !!row.undone, undoneAt: row.undone_at, proposal: row.proposal, why: row.why ?? null, kind: changeOf(row).kind, change: visible(changeOf(row)) })
