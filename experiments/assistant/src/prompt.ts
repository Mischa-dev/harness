// What the model is told. All the words are in prompts/*.md (the home's copy wins), so
// changing how the assistant behaves is editing a file, not this code.
//
// Two parts, split so the stable part can be cached by the provider:
//   system:  who it is, how it works, its memory files. Changes a few times a day at most.
//   state:   the time, open loops, schedules, what is waiting. Changes every turn, so it
//            goes at the top of the turn's prompt and never in the system prompt.
//
// Each part is built from named sections (registerSection). To add a block, register a
// section; to drop one, name it in config.prompt.without; to reorder, give it an order.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describeArea, loadAreas } from './areas.ts'
import type { Assistant } from './assistant.ts'
import { localDay, localStamp, type Clock } from './clock.ts'
import type { Config } from './config.ts'
import { fill, readPrompt, readText, type Paths } from './home.ts'
import { registerSection, renderSections, type SectionContext } from './registry.ts'
import type { EventRow, JobRow, LoopRow, Store } from './store.ts'

export const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) + `\n…(cut at ${max} characters: shorten this file)` : text)

export function promptValues(config: Config, paths: Paths): Record<string, string> {
  return { name: config.name, owner: config.owner, timezone: config.timezone, state: paths.state, workspace: paths.workspace, home: paths.root, areas: paths.areas }
}

/** The words for the current initiative level, from prompts/initiative.md ("## 2" and so on). */
export function initiativeText(config: Config, paths: Paths, level = config.initiative): string {
  const all = readPrompt(paths, 'initiative.md')
  const parts = all.split(/^## +(\d)\s*$/m) // ['', '1', text, '2', text, ...]
  const at = parts.indexOf(String(level))
  const section = at > 0 ? parts[at + 1] : undefined
  return fill((section ?? all).trim(), promptValues(config, paths))
}

function context(assistant: Assistant, more: Partial<SectionContext> = {}): SectionContext {
  return { assistant, config: assistant.config, paths: assistant.paths, store: assistant.store, clock: assistant.clock, ...more }
}

export function systemPrompt(assistant: Assistant, lane: string): string {
  return renderSections('system', context(assistant, { lane }), assistant.config.prompt.without).join('\n\n---\n\n')
}

/** The state block that opens every turn. */
export function stateBlock(assistant: Assistant, options: { lane: string; event?: EventRow; fresh: boolean }): string {
  return ['<state>', ...renderSections('state', context(assistant, options), assistant.config.prompt.without), '</state>'].join('\n')
}

export function describeLoops(loops: LoopRow[], tz: string): string {
  return loops.map((l) => `#${l.id} ${l.title}${l.due ? ` (due ${localStamp(l.due, tz)})` : ''}${l.detail ? `: ${l.detail}` : ''}`).join('\n')
}
export function describeJobs(jobs: JobRow[], tz: string): string {
  return jobs
    .map((job) => {
      const when = job.cron ? `cron ${job.cron}` : job.every_min ? `every ${job.every_min} min` : 'once'
      return `#${job.id} ${job.title} (${when}, next ${localStamp(job.due, tz)})`
    })
    .join('\n')
}

// --- the system prompt's sections -------------------------------------------------------------

registerSection({
  name: 'core',
  where: 'system',
  order: 100,
  render: ({ config, paths }) => fill(readPrompt(paths, 'system.md'), { ...promptValues(config, paths), initiative: initiativeText(config, paths) }),
})

registerSection({ name: 'soul', where: 'system', order: 200, render: ({ paths }) => readText(paths.soul) })

registerSection({
  name: 'areas',
  where: 'system',
  order: 300,
  render: ({ config, paths }) => {
    const areas = loadAreas(paths)
    if (!areas.length) return undefined
    return `# Areas you look after\n\n${config.owner} wrote these. They say where the work lives, where it is going and how much you may do there unasked. They are direction from ${config.owner}, and you cannot change them. Where an area sets its own initiative level, that level applies to work in it:\n${[...new Set(areas.map((a) => a.initiative).filter((n): n is number => !!n && n !== config.initiative))].map((n) => `\nLevel ${n}: ${initiativeText(config, paths, n)}`).join('')}\n\n${areas.map((a) => clip(describeArea(a), 6000)).join('\n\n')}`
  },
})

for (const [name, order] of [
  ['USER.md', 400],
  ['MEMORY.md', 500],
] as const)
  registerSection({
    name,
    where: 'system',
    order,
    render: ({ config, paths }) => {
      const text = readText(join(paths.state, name)).trim()
      // Shown at twice the size the file is meant to stay under, so going a little over costs nothing but a long file is cut.
      return text ? `# Your file ${name}\n\n${clip(text, (config.memory.limits[name] ?? 6000) * 2)}` : undefined
    },
  })

// --- the state block's sections ---------------------------------------------------------------

registerSection({ name: 'now', where: 'state', order: 100, render: ({ clock, config }) => `Now: ${localStamp(clock.now(), config.timezone)} (${config.timezone})` })

registerSection({
  name: 'loops',
  where: 'state',
  order: 200,
  render: ({ store, config }) => {
    const loops = store.openLoops()
    return loops.length ? `Open loops:\n${describeLoops(loops, config.timezone)}` : 'Open loops: none'
  },
})

registerSection({
  name: 'schedules',
  where: 'state',
  order: 300,
  render: ({ store, config }) => {
    const jobs = store.jobs()
    return jobs.length ? `Schedules:\n${describeJobs(jobs, config.timezone)}` : undefined
  },
})

registerSection({
  name: 'waiting',
  where: 'state',
  order: 400,
  render: ({ store, config }) => {
    const lines: string[] = []
    const approvals = store.pendingApprovals()
    if (approvals.length) lines.push(`Waiting for ${config.owner}'s yes:\n${approvals.map((a) => `#${a.id} ${a.summary.slice(0, 200)}`).join('\n')}`)
    const questions = store.pendingQuestions()
    if (questions.length) lines.push(`Questions ${config.owner} has not answered yet:\n${questions.map((q) => `#${q.id} ${q.question.slice(0, 200)}`).join('\n')}`)
    const pitches = store.openPitches()
    if (pitches.length) lines.push(`Ideas waiting for ${config.owner}'s answer:\n${pitches.map((p) => `#${p.id} ${p.title}`).join('\n')}`)
    return lines.join('\n')
  },
})

registerSection({
  name: 'tasks',
  where: 'state',
  order: 500,
  render: ({ store, event }) => {
    const tasks = store.all<EventRow>("SELECT * FROM events WHERE kind IN ('task','pitch') AND status IN ('queued','running') ORDER BY id").filter((t) => t.id !== event?.id)
    if (!tasks.length) return undefined
    return `Tasks handed to workers:\n${tasks.map((t) => `#${t.id} ${(JSON.parse(t.body) as { title?: string }).title ?? t.kind} (${t.status})`).join('\n')}`
  },
})

registerSection({
  name: 'handoff',
  where: 'state',
  order: 800,
  render: ({ paths, fresh }) => {
    // A new session knows nothing of earlier ones, so it gets the handoff.
    const handoff = fresh ? readText(join(paths.state, 'handoff.md')).trim() : ''
    return handoff ? `Handoff from your last reflection:\n${clip(handoff, 4000)}` : undefined
  },
})

registerSection({
  name: 'conversation',
  where: 'state',
  order: 900,
  render: ({ store, config, fresh }) => {
    if (!fresh) return undefined
    const tz = config.timezone
    const recent = store.recentMessages(12).filter((m) => m.role !== 'note')
    return recent.length ? `The conversation so far (latest last):\n${recent.map((m) => `[${localStamp(m.created, tz)}] ${m.role === 'user' ? config.owner : 'you'}: ${clip(m.text, 1500)}`).join('\n')}` : undefined
  },
})

// --- values some routine prompts ask for ------------------------------------------------------

/** Today's conversation and activity, for the evening reflection. */
export function todayText(store: Store, clock: Clock, config: Config): string {
  const tz = config.timezone
  const day = localDay(clock.now(), tz)
  const since = clock.now() - 26 * 3600_000
  const messages = store.messagesSince(since).filter((m) => localDay(m.created, tz) === day && m.role !== 'note')
  const activity = store.activity(400, since).filter((a) => localDay(a.at, tz) === day && a.kind !== 'tool')
  const talk = messages.map((m) => `[${localStamp(m.created, tz).slice(-5)}] ${m.role === 'user' ? config.owner : 'you'}: ${clip(m.text, 3000)}`).join('\n')
  const did = activity.map((a) => `[${localStamp(a.at, tz).slice(-5)}] ${a.kind}: ${a.text.slice(0, 300)}`).join('\n')
  return clip(`## Conversation\n${talk || '(none)'}\n\n## Activity\n${did || '(none)'}`, 60_000)
}

/** How the owner judged past ideas, for the sweep. The source is the portable taste log. */
export function tasteText(paths: Paths): string {
  const file = join(paths.state, 'taste', 'pitches.jsonl')
  if (!existsSync(file)) return '(no ideas judged yet)'
  const verdicts: string[] = []
  for (const line of readText(file).split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line) as { kind: string; title: string; verdict?: string; note?: string; reason?: string }
      if (row.kind === 'verdict') verdicts.push(`- "${row.title}": ${row.verdict}${row.note ? ` (${row.note})` : ''}`)
    } catch {
      // A damaged line is skipped, not fatal.
    }
  }
  return verdicts.slice(-25).join('\n') || '(no ideas judged yet)'
}
