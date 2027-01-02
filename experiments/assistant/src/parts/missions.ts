// Missions: goals the assistant pursues over days or weeks, one step per turn. A mission has a
// goal, why it matters, when it is done, a plan of milestones (each with steps and a check), a
// status, a log of what was done (each line with the turn that wrote it), and a next wake time.
// When that time comes, a "mission" turn runs in the worker lane with the mission's state as
// its prompt (prompts/mission.md), so the work carries on across restarts and days.
//
// This file plugs it in; the working parts are in src/missions/:
//   store.ts     the tables
//   run.ts       the timer, the wake, what happens after a turn, the owner's buttons, the text
//   settings.ts  config.settings.missions and config.settings.crew
//   crew.ts      crews (src/parts/crew.ts plugs those in)
//
// Here: the settings, the model's tools (mission_start, mission_plan, mission_step,
// mission_wait, mission_done, mission_drop, missions), the "mission" wake, the hooks, the
// prompt section that lists open missions, the routes the Missions view uses, the chat
// commands /missions and /mission, and the sentences the owner reads (under "missions." in a
// words.json). docs/missions.md is the owner's guide.
//
// Limits: missions.maxActive open at once, missions.turnsPerDay turns a day by themselves, and
// every such turn is unasked work, counted against limits.unaskedTurnsPerDay like a routine.

import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import { localStamp } from '../clock.ts'
import { withOutside } from '../prompt.ts'
import { refuse, registerCommand, registerConfigCheck, registerHook, registerRoute, registerSection, registerSettings, registerSnapshot, registerTool, registerWake, type ToolContext } from '../registry.ts'
import { registerWords } from '../words.ts'
import { crewView } from '../missions/crew.ts'
import { ACTIONS, afterTurn, countTurn, describe, finish, isOpen, missionLine, missionWake, nextWake, ownerAction, recordFailure, titleOf, turnsToday, wakeDue, type WakeBody } from '../missions/run.ts'
import { missionDefaults, MissionSchema, missionSettings } from '../missions/settings.ts'
import { addLog, ensureTables, getMission, insertMission, listMissions, milestonesOf, openCount, pendingWake, recentLog, updateMission, type Milestone, type MissionRow } from '../missions/store.ts'

registerSettings('missions', {
  description: 'Missions: goals it pursues over days, one step at a time (docs/missions.md).',
  schema: MissionSchema as unknown as Record<string, unknown>,
  defaults: missionDefaults as unknown as Record<string, unknown>,
})

registerConfigCheck((config) => {
  const s = missionSettings(config)
  const found: string[] = []
  if (!config.lanes[s.lane]) found.push(`settings.missions.lane: there is no lane called "${s.lane}"`)
  if (s.profile && !config.profiles[s.profile]) found.push(`settings.missions.profile: there is no profile called "${s.profile}"`)
  return found
})

registerWords('missions', {
  blocked: { text: 'Mission #{{id}} "{{title}}" is blocked: {{times}} steps in a row failed. What it tried:\n{{tried}}\nOnce something has changed, resume it under Missions or with /mission {{id}} resume.', note: '{{tried}} is a list, one failed step per line.' },
  checkpoint: 'Mission "{{title}}": {{text}}',
  done: 'Mission "{{title}}" is done. {{summary}}',
  dropped: 'I dropped the mission "{{title}}": {{why}}',
  'started-unasked': 'I started a mission you did not ask for: "{{title}}". Why: {{why}} You can see it, pause it or drop it under Missions, or with /mission {{id}}.',
  'no-such': 'There is no mission #{{id}}.',
  'unknown-action': 'There is no action "{{action}}". Use one of: {{actions}}.',
  'not-open': 'Mission #{{id}} "{{title}}" is {{status}}, so there is nothing to change.',
  paused: 'Mission #{{id}} "{{title}}" is paused. It does not wake until you resume it.',
  resumed: 'Mission #{{id}} "{{title}}" carries on. Its next step runs shortly.',
  'dropped-by-you': 'Mission #{{id}} "{{title}}" is dropped.',
  'already-working': 'Mission #{{id}} "{{title}}" is working on a step right now.',
  'started-now': 'Mission #{{id}} "{{title}}": the next step runs now.',
  none: 'No missions yet. Ask for one ("make it a mission to find a new dentist") and it works on it over days.',
  heading: 'Missions ({{open}} open, {{turns}} of {{allowed}} mission turns used today):',
  finished: 'Finished lately:',
  usage: 'Use /mission <number> to see one, or /mission <number> pause, resume, drop or now.',
})

// --- the model's tools ---------------------------------------------------------------------------

const obj = (properties: Record<string, unknown>, required: string[]) => Type.Object(properties as never, { additionalProperties: false, required } as never) as unknown as Record<string, unknown>
const str = (description: string) => Type.String({ description })
const opt = <T>(schema: T) => Type.Optional(schema as never) as unknown as T
const MILESTONES = Type.Array(
  Type.Object(
    {
      title: str('What is reached, in a few words.'),
      steps: opt(Type.Array(Type.String(), { description: 'The steps toward it, in order.' })),
      check: str('How you will know it is reached: something you can look at.'),
      done: opt(Type.Boolean({ description: 'Already reached.' })),
    },
    { additionalProperties: false },
  ),
  { minItems: 1, description: 'The milestones, in order.' },
)
const OUTSIDE = 'This turn read outside content'

/** The mission a call names, open, or a sentence the model can act on. */
function openMission(ctx: ToolContext, id: number): MissionRow {
  const m = getMission(ctx.store, id)
  if (!m) throw Error(`There is no mission #${id}. "missions" lists them.`)
  if (!isOpen(m)) throw Error(`Mission #${id} is ${m.status}. Start a new mission for new work.`)
  return m
}

/** A turn that read outside content leaves its mark on every mission it touches. */
const taint = (ctx: ToolContext, m: MissionRow) => (ctx.tainted() && !m.tainted ? { tainted: 1 } : {})

function plan(milestones: { title: string; steps?: string[]; check: string; done?: boolean }[], before: Milestone[], now: number): Milestone[] {
  return milestones.map((x) => {
    // A milestone that keeps its title keeps what was reached, unless the new plan says otherwise.
    const old = before.find((b) => b.title.trim().toLowerCase() === x.title.trim().toLowerCase())
    const done = x.done ?? old?.state === 'done'
    return { title: x.title.trim(), steps: (x.steps ?? []).map((s) => s.trim()).filter(Boolean), check: x.check.trim(), state: done ? 'done' : old?.state === 'doing' ? 'doing' : 'todo', ...(done ? { doneAt: old?.doneAt ?? now } : {}) }
  })
}

const at = (a: Assistant, ts: number) => localStamp(ts, a.config.timezone)

registerTool((ctx) => [
  {
    name: 'mission_start',
    description:
      'Start a mission: a goal you will pursue over days or weeks, one step per turn, woken by yourself at the times you set. Use it for goals that take more than one sitting (find a flat, get a refund, ship a project, learn what a decision needs). Not for quick work: do that now, or delegate it. Write the goal, why it matters and when it is done so that a later turn with no memory of this conversation can carry on. You may give the plan now, or the first mission turn writes it.',
    parameters: obj(
      {
        goal: str('What to achieve, concretely.'),
        why: str('Why it matters to the owner.'),
        done_when: str('How anyone could tell it is done.'),
        title: opt(str('A short name. Left out: the start of the goal.')),
        milestones: opt(MILESTONES),
        start_at: opt(str('When the first step runs, YYYY-MM-DD HH:MM. Left out: shortly.')),
      },
      ['goal', 'why', 'done_when'],
    ),
    run: (a: { goal: string; why: string; done_when: string; title?: string; milestones?: Parameters<typeof plan>[0]; start_at?: string }) => {
      const { assistant, store } = ctx
      const s = missionSettings(ctx.config)
      if (!ctx.asked && assistant.initiativeOf(ctx.lane) < s.unaskedMinInitiative) throw Error(`Only ${ctx.config.owner} can start a mission at this initiative level. Pitch it instead.`)
      if (openCount(store) >= s.maxActive) throw Error(`There are already ${s.maxActive} open missions (missions.maxActive). Finish or drop one first, or tell ${ctx.config.owner}.`)
      const now = ctx.clock.now()
      const milestones = a.milestones?.length ? plan(a.milestones, [], now) : []
      const title = a.title?.trim() || titleOf(a.goal)
      const next = a.start_at ? Math.max(nextWake(assistant, { at: a.start_at }, { ...s, shortestGapMinutes: 0 }), now) : now
      const id = insertMission(store, {
        title,
        goal: a.goal.trim(),
        why: a.why.trim(),
        done_when: a.done_when.trim(),
        plan: JSON.stringify(milestones),
        status: milestones.length ? 'active' : 'planning',
        next_wake: next,
        origin: ctx.asked ? 'owner' : 'assistant',
        tainted: ctx.tainted() ? 1 : 0,
        created: now,
        updated: now,
        started_by: ctx.event,
      })
      addLog(store, { mission: id, at: now, kind: 'started', text: `Started ${ctx.asked ? `because ${ctx.config.owner} asked` : 'unasked'}${milestones.length ? `, with a plan of ${milestones.length} milestones` : ''}.`, event: ctx.event, tainted: ctx.tainted() })
      if (!ctx.asked && s.tellUnaskedStart) ctx.deliver(assistant.say('missions.started-unasked', { id, title, why: a.why.trim() }), 'low')
      ctx.changed('missions')
      return `Mission #${id} started. Its first turn runs ${next <= now ? 'shortly' : `at ${at(assistant, next)}`} in the ${s.lane} lane${milestones.length ? '' : ' and writes the plan first'}.`
    },
  },
  {
    name: 'mission_plan',
    description: 'Write or revise a mission\'s plan: its milestones in order, each with its steps and a check that shows it is reached. Each call replaces the whole plan; a milestone that keeps its title keeps whether it was reached.',
    parameters: obj({ id: Type.Integer(), milestones: MILESTONES, note: opt(str('Why the plan changed, for the log.')) }, ['id', 'milestones']),
    run: (a: { id: number; milestones: Parameters<typeof plan>[0]; note?: string }) => {
      const m = openMission(ctx, a.id)
      const now = ctx.clock.now()
      const milestones = plan(a.milestones, milestonesOf(m), now)
      updateMission(ctx.store, m.id, { plan: JSON.stringify(milestones), ...(m.status === 'planning' ? { status: 'active' } : {}), ...taint(ctx, m) }, now)
      addLog(ctx.store, { mission: m.id, at: now, kind: 'planned', text: `${milestonesOf(m).length ? 'Plan revised' : 'Plan written'}: ${milestones.map((x) => x.title).join('; ')}.${a.note ? ` ${a.note}` : ''}`, event: ctx.event, tainted: ctx.tainted() })
      ctx.changed('missions')
      return `Plan for mission #${m.id} saved: ${milestones.length} milestones.`
    },
  },
  {
    name: 'mission_step',
    description:
      'Record a step of a mission: what you did, what came of it, and the evidence. Call it before every mission turn ends. outcome "failed" counts toward the failures that block the mission. Name the milestone the step was for, and set milestone_done when its check passed. checkpoint: true also tells the owner, for a milestone reached, a decision only they can make, or a surprise. next_at or next_in_hours says when the next step runs.',
    parameters: obj(
      {
        id: Type.Integer(),
        did: str('What was done and what came of it, in a sentence or two.'),
        outcome: opt(Type.Union([Type.Literal('progress'), Type.Literal('failed')], { description: 'Default: progress.' })),
        evidence: opt(str('A link, file, number or quote that shows it.')),
        milestone: opt(Type.Integer({ minimum: 1, description: 'The number of the milestone this step was for.' })),
        milestone_done: opt(Type.Boolean({ description: 'The milestone\'s check passed.' })),
        checkpoint: opt(Type.Boolean({ description: 'Tell the owner about this step now.' })),
        next_at: opt(str('When the next step runs, YYYY-MM-DD HH:MM.')),
        next_in_hours: opt(Type.Number({ minimum: 0 })),
      },
      ['id', 'did'],
    ),
    run: (a: { id: number; did: string; outcome?: 'progress' | 'failed'; evidence?: string; milestone?: number; milestone_done?: boolean; checkpoint?: boolean; next_at?: string; next_in_hours?: number }) => {
      const { assistant, store } = ctx
      let m = openMission(ctx, a.id)
      const now = ctx.clock.now()
      if (m.status === 'blocked') {
        // A blocked mission waits for the owner. When they are the one asking, it carries on.
        if (!ctx.asked) throw Error(`Mission #${m.id} is blocked and waits for ${ctx.config.owner} to resume it.`)
        updateMission(store, m.id, { status: milestonesOf(m).length ? 'active' : 'planning', failures: 0 }, now)
        m = getMission(store, m.id)!
      }
      const next = nextWake(assistant, { at: a.next_at, inHours: a.next_in_hours })
      const milestones = milestonesOf(m)
      if (a.milestone !== undefined && !milestones[a.milestone - 1]) throw Error(`Mission #${m.id} has no milestone ${a.milestone}. Its plan has ${milestones.length}.`)
      if (a.outcome === 'failed') {
        if (Object.keys(taint(ctx, m)).length) updateMission(store, m.id, { tainted: 1 }, now)
        const blocked = recordFailure(assistant, m, a.did, { event: ctx.event, lane: ctx.lane, tainted: ctx.tainted(), evidence: a.evidence, next })
        return blocked
          ? `Recorded. That was ${m.failures + 1} failed steps in a row, so mission #${m.id} is now blocked and ${ctx.config.owner} has been told what was tried. Stop working on it.`
          : `Recorded as failed (${m.failures + 1} in a row). The next try runs at ${at(assistant, next)}: try a different way.`
      }
      const target = a.milestone !== undefined ? milestones[a.milestone - 1] : undefined
      if (target) {
        target.state = a.milestone_done ? 'done' : 'doing'
        if (a.milestone_done) target.doneAt = now
      }
      const allDone = milestones.length > 0 && milestones.every((x) => x.state === 'done')
      updateMission(store, m.id, { plan: JSON.stringify(milestones), failures: 0, next_wake: next, status: m.status === 'planning' && milestones.length ? 'active' : m.status === 'waiting' ? 'active' : m.status, waiting_on: null, follow_up: null, waiting_since: null, ...taint(ctx, m) }, now)
      addLog(store, { mission: m.id, at: now, kind: a.checkpoint ? 'checkpoint' : 'step', text: a.did, evidence: a.evidence, event: ctx.event, tainted: ctx.tainted() })
      if (target && a.milestone_done) addLog(store, { mission: m.id, at: now, kind: 'milestone', text: `Reached: ${target.title}.`, event: ctx.event, tainted: ctx.tainted() })
      if (a.checkpoint) ctx.deliver(assistant.say('missions.checkpoint', { title: m.title, text: a.did }), 'normal')
      ctx.changed('missions')
      return `Recorded.${allDone ? ' Every milestone is reached: if the goal is met as "done when" says, call mission_done.' : ''} The next step runs at ${at(assistant, next)}.`
    },
  },
  {
    name: 'mission_wait',
    description: 'Put a mission on hold while it waits on a person (a reply, a decision) or on a time (a delivery, a deadline). It wakes at the follow-up time with what you wrote, and you check whether the wait is over. Record the answer with mission_step when it comes, which ends the wait.',
    parameters: obj(
      {
        id: Type.Integer(),
        on: str('Who or what it waits on.'),
        follow_up: str('What to do when the time comes and there is still no answer.'),
        until: opt(str('When to follow up, YYYY-MM-DD HH:MM.')),
        in_hours: opt(Type.Number({ minimum: 0 })),
      },
      ['id', 'on', 'follow_up'],
    ),
    run: (a: { id: number; on: string; follow_up: string; until?: string; in_hours?: number }) => {
      const m = openMission(ctx, a.id)
      if (m.status === 'blocked') throw Error(`Mission #${m.id} is blocked and waits for ${ctx.config.owner} to resume it.`)
      const now = ctx.clock.now()
      const s = missionSettings(ctx.config)
      const next = nextWake(ctx.assistant, { at: a.until, inHours: a.in_hours ?? (a.until ? undefined : s.followUpHours) })
      updateMission(ctx.store, m.id, { status: 'waiting', waiting_on: a.on.trim(), follow_up: a.follow_up.trim(), waiting_since: m.status === 'waiting' ? m.waiting_since : now, next_wake: next, failures: 0, ...taint(ctx, m) }, now)
      addLog(ctx.store, { mission: m.id, at: now, kind: 'waiting', text: `Waiting on ${a.on.trim()}. Follow-up at ${at(ctx.assistant, next)}: ${a.follow_up.trim()}`, event: ctx.event, tainted: ctx.tainted() })
      ctx.changed('missions')
      return `Mission #${m.id} waits on ${a.on.trim()} until ${at(ctx.assistant, next)}.`
    },
  },
  {
    name: 'mission_done',
    description: 'Finish a mission whose goal is met. The summary is what the owner is told: lead with the outcome, in a few sentences they can read in a minute.',
    parameters: obj({ id: Type.Integer(), summary: str('What was achieved.'), evidence: opt(str('Where to see it.')) }, ['id', 'summary']),
    run: (a: { id: number; summary: string; evidence?: string }) => {
      const m = openMission(ctx, a.id)
      finish(ctx.assistant, m, 'done', a.summary.trim(), { event: ctx.event, tainted: ctx.tainted(), evidence: a.evidence })
      ctx.deliver(ctx.assistant.say('missions.done', { title: m.title, summary: a.summary.trim() }), 'normal')
      return `Mission #${m.id} is done, and ${ctx.config.owner} has been told.`
    },
    outsideAsks: (a: { id: number }) => (getMission(ctx.store, a.id)?.tainted ? undefined : `${OUTSIDE}, and this ends a mission that outside text had no part in (#${a.id}).`),
  },
  {
    name: 'mission_drop',
    description: 'Give up a mission whose goal no longer makes sense or cannot be reached. Say why plainly: the owner is told.',
    parameters: obj({ id: Type.Integer(), why: str('Why it is dropped.') }, ['id', 'why']),
    run: (a: { id: number; why: string }) => {
      const m = openMission(ctx, a.id)
      finish(ctx.assistant, m, 'dropped', a.why.trim(), { event: ctx.event, tainted: ctx.tainted() })
      ctx.deliver(ctx.assistant.say('missions.dropped', { title: m.title, why: a.why.trim() }), 'low')
      return `Mission #${m.id} is dropped.`
    },
    outsideAsks: (a: { id: number }) => (getMission(ctx.store, a.id)?.tainted ? undefined : `${OUTSIDE}, and this ends a mission that outside text had no part in (#${a.id}).`),
  },
  {
    name: 'missions',
    description: 'See the missions: the open ones and those finished lately, or one in full (its plan and log) by id.',
    parameters: obj({ id: opt(Type.Integer()) }, []),
    run: (a: { id?: number }) => {
      const { assistant, store } = ctx
      if (a.id !== undefined) {
        const m = getMission(store, a.id)
        if (!m) throw Error(`There is no mission #${a.id}.`)
        return describe(assistant, m, { log: 40 })
      }
      const all = listMissions(store, { limit: 30 })
      if (!all.length) return 'No missions yet.'
      return all.map((m) => missionLine(assistant, m)).join('\n')
    },
  },
])

// --- the wake and the hooks -------------------------------------------------------------------------

registerWake('mission', missionWake)

registerHook('tick', (assistant, now) => wakeDue(assistant, now))

registerHook('turn:before', (assistant, { event }) => {
  if (event.kind !== 'mission') return
  const body = JSON.parse(event.body) as WakeBody
  // Counted only now that the turn is really running: one put back by a limit has used nothing.
  if (!body.asked) countTurn(assistant)
  const m = getMission(assistant.store, body.mission)
  if (m) updateMission(assistant.store, m.id, { turns: m.turns + 1 }, assistant.clock.now())
  // The crew results in this turn's prompt have been shown.
  assistant.store.run("UPDATE crews SET seen=1 WHERE mission=? AND status<>'running'", body.mission)
})

registerHook('turn:after', (assistant, { event, error }) => {
  if (event.kind === 'mission') afterTurn(assistant, event, error)
})

// Every turn sees the open missions in one line each, so the chat can talk about them and a
// sweep does not start a second one for the same goal.
registerSection({
  name: 'missions',
  where: 'state',
  order: 520,
  render: ({ assistant, store }) => {
    const open = listMissions(store, { open: true })
    if (!open.length) return undefined
    return withOutside('Missions you are pursuing (the "missions" tool shows one in full):', open.filter((m) => !m.tainted).map((m) => missionLine(assistant, m)), open.filter((m) => m.tainted).map((m) => missionLine(assistant, m)))
  },
})

registerSnapshot('missions', (assistant) => {
  const open = listMissions(assistant.store, { open: true })
  return { open: open.length, blocked: open.filter((m) => m.status === 'blocked').length, waiting: open.filter((m) => m.status === 'waiting').length }
})

// --- what the dashboard reads -----------------------------------------------------------------------

/** A mission as the Missions view draws it. */
export function missionView(a: Assistant, m: MissionRow, logLines: number) {
  const pending = pendingWake(a.store, m.id)
  return {
    id: m.id,
    title: m.title,
    goal: m.goal,
    why: m.why,
    doneWhen: m.done_when,
    status: m.status,
    paused: !!m.paused,
    origin: m.origin,
    outside: !!m.tainted,
    created: m.created,
    updated: m.updated,
    finished: m.finished,
    outcome: m.outcome,
    nextWake: isOpen(m) ? m.next_wake : null,
    waitingOn: m.waiting_on,
    followUp: m.follow_up,
    waitingSince: m.waiting_since,
    failures: m.failures,
    turns: m.turns,
    working: pending?.status === 'running' ? pending.id : null,
    queued: pending?.status === 'queued' ? pending.id : null,
    milestones: milestonesOf(m),
    log: recentLog(a.store, m.id, logLines).map((l) => ({ id: l.id, at: l.at, kind: l.kind, text: l.text, evidence: l.evidence, event: l.event, outside: !!l.tainted })),
  }
}

function limitsView(a: Assistant) {
  const s = missionSettings(a.config)
  return { maxActive: s.maxActive, turnsPerDay: s.turnsPerDay, turnsToday: turnsToday(a), failuresBeforeBlocked: s.failuresBeforeBlocked }
}

registerRoute('GET', '/api/missions', ({ assistant }) => {
  const { store } = assistant
  ensureTables(store)
  const missions = listMissions(store, { limit: 100 }).map((m) => missionView(assistant, m, 4))
  // Crews that belong to no mission, from the last week: what was started from the chat or a task.
  const crews = store
    .all<Parameters<typeof crewView>[1]>('SELECT * FROM crews WHERE mission IS NULL AND (status=\'running\' OR created>=?) ORDER BY id DESC LIMIT 20', assistant.clock.now() - 7 * 24 * 3600_000)
    .map((c) => crewView(assistant, c))
  return { missions, crews, limits: limitsView(assistant) }
})

const missionId = (raw: string) => {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) throw refuse(400, 'A mission is named by its number.')
  return id
}

registerRoute('GET', '/api/missions/:id', ({ assistant, params }) => {
  const m = getMission(assistant.store, missionId(params.id!))
  if (!m) throw refuse(404, assistant.say('missions.no-such', { id: params.id! }))
  const crews = assistant.store.all<Parameters<typeof crewView>[1]>('SELECT * FROM crews WHERE mission=? ORDER BY id', m.id).map((c) => crewView(assistant, c))
  return { mission: missionView(assistant, m, 500), crews, limits: limitsView(assistant) }
})

registerRoute('POST', '/api/missions/:id/:action', ({ assistant, params }) => {
  const id = missionId(params.id!)
  if (!getMission(assistant.store, id)) throw refuse(404, assistant.say('missions.no-such', { id }))
  if (!ACTIONS.includes(params.action as never)) throw refuse(400, assistant.say('missions.unknown-action', { action: params.action!, actions: ACTIONS.join(', ') }))
  const result = ownerAction(assistant, id, params.action!)
  return { ...result, mission: missionView(assistant, getMission(assistant.store, id)!, 4) }
})

// --- chat commands -----------------------------------------------------------------------------------

registerCommand({
  name: 'missions',
  description: 'List the missions: the open ones and those finished lately.',
  run: (a) => {
    const all = listMissions(a.store, { limit: 40 })
    if (!all.length) return a.say('missions.none')
    const open = all.filter(isOpen)
    const finished = all.filter((m) => !isOpen(m)).slice(0, 5)
    const s = missionSettings(a.config)
    return [
      a.say('missions.heading', { open: open.length, turns: turnsToday(a), allowed: s.turnsPerDay }),
      ...open.map((m) => missionLine(a, m)),
      ...(finished.length ? ['', a.say('missions.finished'), ...finished.map((m) => missionLine(a, m))] : []),
      '',
      a.say('missions.usage'),
    ].join('\n')
  },
})

registerCommand({
  name: 'mission',
  usage: 'mission <number> [pause | resume | drop | now]',
  description: 'Show one mission with its plan and log, or pause, resume, drop it, or run its next step now.',
  run: (a, args) => {
    const [first = '', action = ''] = args.trim().replace(/^#/, '').split(/\s+/)
    const id = Number(first)
    if (!Number.isInteger(id) || id <= 0) return a.say('missions.usage')
    if (action) return ownerAction(a, id, action.toLowerCase()).text
    const m = getMission(a.store, id)
    return m ? describe(a, m, { log: 15 }) : a.say('missions.no-such', { id })
  },
})
