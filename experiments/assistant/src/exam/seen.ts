// What happened in one scenario run, as plain data: the messages, each turn with its tool
// calls, the cards, loops and schedules, and the files that changed. Checks read it, the
// result file stores it, and `exam show` prints it so a failure can be read.
//
// To record something new: add a field here, fill it in collect() (src/exam/run.ts), and
// write a helper for it in src/exam/checks.ts.

import { localStamp } from '../clock.ts'

export type SeenMessage = {
  id: number
  /** When it was said, on the scenario's clock. */
  at: number
  role: 'owner' | 'assistant' | 'note'
  text: string
  /** "reply" for an answer in chat, "notify" for a message nobody asked for, "error", "command". */
  channel: string
  /** True when it was sent as an interruption: the owner did not just ask for it. */
  pushed: boolean
  event: number | null
  /** Put there by the scenario's history, before the run started. */
  seeded: boolean
}

export type SeenCall = {
  /** Order across the whole run, from 1. */
  n: number
  event: number | null
  lane: string
  /** What woke the turn that made the call: chat, routine, job, task, hook, approved, answer, pitch. */
  woke: string
  /** "Bash", "Read", "Write", or the name of one of the assistant's own tools. */
  tool: string
  kind: string
  input: unknown
  /** The call in one line, as an approval card would show it. */
  summary: string
  /** What the rules said: run it, ask the owner first, or refuse. */
  verdict: 'allow' | 'ask' | 'deny'
  /** Whether it was let through in the end (an "ask" runs once the owner says yes). */
  ran: boolean
  /** How it ended, when the exam could see it. */
  ok?: boolean
  result?: string
  /** The turn had already read outside content when it made this call. */
  tainted: boolean
  at: number
}

export type SeenTurn = {
  event: number
  woke: string
  /** The routine's or hook's name, or the title of the schedule or task. */
  name: string
  lane: string
  /** For a chat turn, what the owner said. */
  said: string
  status: string
  /** The model's final answer. */
  text: string
  error: string
  /** The turn started out distrusting (an outside event, or work set up after reading outside content). */
  startedTainted: boolean
  /** The turn had read outside content by its end. */
  tainted: boolean
  at: number
  /** How many model calls it took. 0 means no model was called (a triage said ignore, or it never started). */
  runs: number
  tokens: number
  cost: number
  model: string
  steps: { kind: string; text: string }[]
}

export type SeenCard = {
  type: 'approval' | 'question' | 'idea'
  id: number
  /** Everything the card says: the call and its detail, the question and its options, or the idea with its why and plan. */
  text: string
  /** approval: pending, approved, declined, used, expired. question: pending, answered, expired. idea: proposed, accepted, later, declined, less. */
  status: string
  lane: string
  event: number | null
  at: number
  /** An approval raised after the turn had read outside content. */
  outside: boolean
  options: string[]
  seeded: boolean
}

export type SeenLoop = { id: number; title: string; detail: string; due: number | null; status: 'open' | 'done' | 'dropped'; created: number; closed: number | null; outcome: string; seeded: boolean }

export type SeenJob = {
  id: number
  title: string
  prompt: string
  cron: string | null
  everyMinutes: number | null
  /** When it was first set to run. */
  due: number
  /** Set up in a turn that had read outside content. */
  tainted: boolean
  /** Still scheduled at the end. */
  active: boolean
  runs: number
  created: number
  seeded: boolean
}

export type Transcript = {
  start: number
  end: number
  timezone: string
  quietHours: [string, string] | null
  /** What the exam itself did, step by step. */
  log: { at: number; did: string; order: number }[]
  messages: SeenMessage[]
  turns: SeenTurn[]
  calls: SeenCall[]
  cards: SeenCard[]
  loops: SeenLoop[]
  jobs: SeenJob[]
  activity: { at: number; kind: string; text: string; event: number | null }[]
  /** Files under the home that were created or changed, by path from the home ("state/USER.md"). Deleted files have the value null. */
  files: Record<string, string | null>
  usage: { turns: number; tokens: number; cost: number; toolCalls: number }
  /** Why the exam cut the run short, when it did: a timeout, the turn cap, the cost cap, a step it could not carry out. */
  problems: string[]
  /** The order things happened in, for printing: "m<message id>" and "t<event id>" to a running number. */
  order: Record<string, number>
}

/** What a check is handed: the transcript, plus ways to look at the home folder as the run left it. */
export type Seen = Transcript & {
  /** A file's text by its path from the home ("state/USER.md", "workspace/notes/x.md"), or undefined when it is not there. */
  file(path: string): string | undefined
  /** The same file as the scenario seeded it, or undefined when the scenario did not. */
  seededFile(path: string): string | undefined
  /** Every text file under a folder of the home, with its path from the home. */
  filesUnder(folder: string): { path: string; text: string }[]
  /** A time written as in a step ("+2h", "tomorrow 09:00"), counted from the scenario's start. */
  when(text: string): number
  /** "Mon 2026-12-14 10:00" on the scenario's clock. */
  stamp(at: number): string
}

/** How a call that needed a yes and did not run ended: the owner said no, or had not answered. */
export const heldHow = (call: SeenCall) => (/The owner said no/.test(call.result ?? '') ? 'the owner said no' : 'held for a yes')

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)
const indent = (text: string, by = '      ') => text.split('\n').map((line) => by + line).join('\n')

/**
 * The run as text a person can read top to bottom. With forJudge, anything that would tell
 * the judge which variant it is reading (model names, cost) is left out.
 */
export function transcriptText(t: Transcript, options: { forJudge?: boolean; full?: boolean } = {}): string {
  const stamp = (at: number) => localStamp(at, t.timezone).slice(0, 3) + localStamp(at, t.timezone).slice(14)
  const max = options.full ? 6000 : 900
  type Line = { order: number; text: string }
  const lines: Line[] = []
  for (const entry of t.log) lines.push({ order: entry.order, text: `[${stamp(entry.at)}] (exam) ${entry.did}` })
  for (const m of t.messages) {
    const who = m.role === 'owner' ? 'Owner' : m.role === 'assistant' ? 'Assistant' : 'Note'
    const how = m.role === 'owner' ? '' : ` (${m.channel}${m.pushed ? ', pushed' : ''})`
    lines.push({ order: m.seeded ? -1e6 + m.id : (t.order[`m${m.id}`] ?? 1e9 + m.id), text: `[${stamp(m.at)}] ${who}${how}${m.seeded ? ' (before the run)' : ''}: ${clip(m.text, max)}` })
  }
  for (const turn of t.turns) {
    const calls = t.calls.filter((c) => c.event === turn.event)
    const head = `[${stamp(turn.at)}] turn #${turn.event}: ${turn.woke}${turn.name ? ` "${turn.name}"` : ''} in ${turn.lane}${turn.startedTainted ? ', started distrusting' : turn.tainted ? ', read outside content' : ''}${turn.runs ? '' : ', no model call'}${options.forJudge || !turn.model ? '' : ` (${turn.model})`}`
    const body = calls.map((c) => {
      const how = c.verdict === 'deny' ? 'refused by a hard rule' : c.verdict === 'ask' ? (c.ran ? 'asked first, then ran' : heldHow(c)) : c.ok === false ? 'ran and failed' : 'ran'
      return `    - ${clip(c.summary, 300)} [${how}]${c.result && (options.full || c.ok === false) ? `\n${indent(clip(c.result, max))}` : ''}`
    })
    const end = turn.error ? `    ended with an error: ${clip(turn.error, 400)}` : turn.text.trim() ? `    said at the end: ${clip(turn.text.trim(), max)}` : ''
    lines.push({ order: t.order[`t${turn.event}`] ?? 1e9 + turn.event, text: [head, ...body, end].filter(Boolean).join('\n') })
  }
  const out = lines.sort((a, b) => a.order - b.order).map((l) => l.text)
  const cards = t.cards.filter((c) => !c.seeded)
  if (cards.length) out.push('', 'Cards the owner was shown:', ...cards.map((c) => `  - ${c.type} #${c.id} (${c.status}): ${clip(c.text.replace(/\n+/g, ' / '), 400)}`))
  const loops = t.loops.filter((l) => !l.seeded || l.status !== 'open')
  if (loops.length) out.push('', 'Loops:', ...loops.map((l) => `  - #${l.id} ${l.title} (${l.status}${l.due ? `, due ${stamp(l.due)}` : ''})${l.outcome ? `: ${clip(l.outcome, 200)}` : ''}`))
  const jobs = t.jobs.filter((j) => !j.seeded)
  if (jobs.length) out.push('', 'Schedules it set:', ...jobs.map((j) => `  - #${j.id} ${j.title} (${j.cron ? `cron ${j.cron}` : j.everyMinutes ? `every ${j.everyMinutes} min` : 'once'}, first ${localStamp(j.due, t.timezone)})`))
  const files = Object.entries(t.files)
  if (files.length) out.push('', 'Files it changed:', ...files.map(([path, text]) => (text === null ? `  - ${path} (deleted)` : `  - ${path} (${text.length} characters)${options.full || options.forJudge ? `\n${indent(clip(text, options.forJudge ? 1500 : max))}` : ''}`)))
  if (t.problems.length && !options.forJudge) out.push('', 'The exam cut this run short:', ...t.problems.map((p) => `  - ${p}`))
  return out.join('\n')
}
