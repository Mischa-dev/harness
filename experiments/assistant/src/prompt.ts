// What the model is told. All the words are in prompts/*.md (the home's copy wins), so
// changing how the assistant behaves is editing a file, not this code.
//
// Two parts, split so the stable part can be cached by the provider:
//   system:  who it is, how it works, its memory files. Changes a few times a day at most.
//   state:   the time, open loops, schedules, what is waiting. Changes every turn, so it
//            goes at the top of the turn's prompt and never in the system prompt.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { localDay, localStamp, type Clock } from './clock.ts'
import { fill, readPrompt, readText, type Config, type Paths } from './home.ts'
import type { Store } from './store.ts'
import { describeJobs, describeLoops } from './tools.ts'

const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) + `\n…(cut at ${max} characters: shorten this file)` : text)

export function promptValues(config: Config, paths: Paths): Record<string, string> {
  return { name: config.name, owner: config.owner, timezone: config.timezone, state: paths.state, workspace: paths.workspace, home: paths.root }
}

/** The words for the current initiative level, from prompts/initiative.md ("## 2" and so on). */
export function initiativeText(config: Config, paths: Paths): string {
  const all = readPrompt(paths, 'initiative.md')
  const parts = all.split(/^## +(\d)\s*$/m) // ['', '1', text, '2', text, ...]
  const at = parts.indexOf(String(config.initiative))
  const section = at > 0 ? parts[at + 1] : undefined
  return fill((section ?? all).trim(), promptValues(config, paths))
}

export function systemPrompt(config: Config, paths: Paths): string {
  const values = { ...promptValues(config, paths), initiative: initiativeText(config, paths) }
  const parts = [fill(readPrompt(paths, 'system.md'), values)]
  const soul = readText(paths.soul).trim()
  if (soul) parts.push(soul)
  for (const [title, file] of [
    ['USER.md', join(paths.state, 'USER.md')],
    ['MEMORY.md', join(paths.state, 'MEMORY.md')],
  ] as const) {
    const text = readText(file).trim()
    if (text) parts.push(`# Your file ${title}\n\n${clip(text, 12_000)}`)
  }
  return parts.join('\n\n---\n\n')
}

/** The state block that opens every turn. */
export function stateBlock(store: Store, clock: Clock, config: Config, paths: Paths, options: { fresh: boolean }): string {
  const tz = config.timezone
  const now = clock.now()
  const lines = [`<state>`, `Now: ${localStamp(now, tz)} (${tz})`]
  const loops = store.openLoops()
  lines.push(loops.length ? `Open loops:\n${describeLoops(loops, tz)}` : 'Open loops: none')
  const jobs = store.jobs()
  if (jobs.length) lines.push(`Schedules:\n${describeJobs(jobs, tz)}`)
  const approvals = store.pendingApprovals()
  if (approvals.length) lines.push(`Waiting for ${config.owner}'s yes:\n${approvals.map((a) => `#${a.id} ${a.summary.slice(0, 200)}`).join('\n')}`)
  const pitches = store.openPitches()
  if (pitches.length) lines.push(`Ideas waiting for ${config.owner}'s answer:\n${pitches.map((p) => `#${p.id} ${p.title}`).join('\n')}`)
  if (options.fresh) {
    // A new session knows nothing of earlier ones, so it gets the handoff and the tail of the conversation.
    const handoff = readText(join(paths.state, 'handoff.md')).trim()
    if (handoff) lines.push(`Handoff from your last reflection:\n${clip(handoff, 4000)}`)
    const recent = store.recentMessages(12).filter((m) => m.role !== 'note')
    if (recent.length) lines.push(`The conversation so far (latest last):\n${recent.map((m) => `[${localStamp(m.created, tz)}] ${m.role === 'user' ? config.owner : 'you'}: ${clip(m.text, 1500)}`).join('\n')}`)
  }
  lines.push('</state>')
  return lines.join('\n')
}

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
      const row = JSON.parse(line) as { kind: string; title: string; verdict?: string; note?: string }
      if (row.kind === 'verdict') verdicts.push(`- "${row.title}": ${row.verdict}${row.note ? ` (${row.note})` : ''}`)
    } catch {
      // A damaged line is skipped, not fatal.
    }
  }
  return verdicts.slice(-25).join('\n') || '(no ideas judged yet)'
}
