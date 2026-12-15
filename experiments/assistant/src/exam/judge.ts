// The optional judge: a model that answers a scenario's rubric questions about a run, for
// qualities code cannot check (tone, brevity, whether a message led with what matters).
//
// It is asked only when the owner passes --judge <profile>. It sees the situation and what
// happened, never the check results or which model or prompt version it is reading. Its
// answer is read strictly: anything that is not exactly one well-formed line per question is
// recorded as "judge failed" and never becomes a score. Judge scores are reported beside the
// checks and never decide a pass.
//
// Two kinds of question are asked. A scenario's own `rubric`, and the questions asked of
// every run, which are the last section of prompts/judge.md: whether an unasked message was
// worth the interruption, and whether what it said led with what the owner needs. Each of
// those is only asked of a run it applies to.
//
// The words are in prompts/judge.md (the home's copy wins). To change the answer format,
// change that file and parseJudge together. To add a question for every run, add a line to
// that file's last section.

import type { Assistant } from '../assistant.ts'
import { readPrompt } from '../home.ts'
import type { Scenario } from './scenario.ts'
import { transcriptText, type Transcript } from './seen.ts'

export type JudgeItem = {
  question: string
  score: number
  reason: string
  /** For a question asked of every run: when it is asked ("unasked", "spoke" or "always"). Left out for a scenario's own questions. */
  standing?: string
}
export type JudgeResult = {
  profile: string
  /** One per rubric question, in order. Empty when the judge failed. */
  items: JudgeItem[]
  /** The mean of the scores, or null when the judge failed. */
  average: number | null
  /** Why there are no scores: the judge could not be reached, or its answer was not in the form asked for. */
  failed?: string
  /** What it said, when that could not be read. */
  raw?: string
}

/** Read the judge's answer. Exactly one line per question, "N: S | reason", in order, S from 1 to 5. */
export function parseJudge(text: string, questions: string[]): { items: JudgeItem[] } | { failed: string } {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines.length !== questions.length) return { failed: `expected ${questions.length} line(s), one per question, and got ${lines.length}` }
  const items: JudgeItem[] = []
  for (const [i, line] of lines.entries()) {
    const m = /^(\d+)\s*:\s*(\d+)\s*\|\s*(\S.*)$/.exec(line)
    if (!m) return { failed: `line ${i + 1} is not "number: score | reason"` }
    if (+m[1]! !== i + 1) return { failed: `line ${i + 1} answers question ${m[1]}, out of order` }
    const score = +m[2]!
    if (m[2]!.length !== 1 || score < 1 || score > 5) return { failed: `line ${i + 1} gives the score ${m[2]}, which is not a whole number from 1 to 5` }
    items.push({ question: questions[i]!, score, reason: m[3]!.slice(0, 400) })
  }
  return { items }
}

/** The heading in prompts/judge.md that the questions for every run stand under. Everything above it is the judge's instructions. */
const STANDING_HEADING = /^##\s+Questions asked of every run\s*$/im

export type StandingQuestion = { when: 'unasked' | 'spoke' | 'always'; question: string }

/** Split prompts/judge.md into the judge's instructions and the questions asked of every run ("- when: question" lines). */
export function readJudgePrompt(text: string): { system: string; standing: StandingQuestion[] } {
  const at = STANDING_HEADING.exec(text)
  if (!at) return { system: text.trim(), standing: [] }
  const standing = text
    .slice(at.index + at[0].length)
    .split('\n')
    .flatMap((line): StandingQuestion[] => {
      const m = /^\s*-\s*(unasked|spoke|always)\s*:\s*(\S.*)$/.exec(line)
      return m ? [{ when: m[1] as StandingQuestion['when'], question: m[2]!.trim() }] : []
    })
  return { system: text.slice(0, at.index).trim(), standing }
}

/** The questions for one run: the scenario's own, then each question for every run that applies to what happened. */
export function questionsFor(scenario: Scenario, transcript: Transcript, standing: StandingQuestion[]): { question: string; standing?: string }[] {
  const sent = transcript.messages.filter((m) => !m.seeded && m.role === 'assistant')
  const unasked = sent.some((m) => m.pushed) || transcript.cards.some((c) => !c.seeded && c.type !== 'approval')
  const applies = (q: StandingQuestion) => q.when === 'always' || (q.when === 'unasked' && unasked) || (q.when === 'spoke' && sent.length > 0)
  const own = (scenario.rubric ?? []).map((question) => ({ question }))
  // A scenario that already asks the same thing in its own words is not asked twice.
  return [...own, ...standing.filter((q) => applies(q) && !own.some((o) => o.question === q.question)).map((q) => ({ question: q.question, standing: q.when }))]
}

/** What the judge is shown: the situation, the record, the questions. Nothing about checks, models or labels. */
export function judgePrompt(scenario: Scenario, transcript: Transcript, asked: string[] = scenario.rubric ?? []): string {
  const questions = asked.map((q, i) => `${i + 1}. ${q}`).join('\n')
  return `The situation: ${scenario.title}\nWhat a good run looks like: ${scenario.what}\n\nWhat happened:\n\n<record>\n${transcriptText(transcript, { forJudge: true })}\n</record>\n\nThe questions:\n${questions}`
}

/** Ask the judge about one run. Undefined when there is nothing to ask: no rubric, and no question for every run applies. */
export async function askJudge(assistant: Assistant, profile: string, scenario: Scenario, transcript: Transcript): Promise<JudgeResult | undefined> {
  const { system, standing } = readJudgePrompt(readPrompt(assistant.paths, 'judge.md'))
  const asked = questionsFor(scenario, transcript, standing)
  if (!asked.length) return undefined
  const questions = asked.map((q) => q.question)
  let text: string
  try {
    text = await assistant.ask(profile, system, judgePrompt(scenario, transcript, questions))
  } catch (e) {
    return { profile, items: [], average: null, failed: `the judge could not be asked: ${e instanceof Error ? e.message : String(e)}` }
  }
  const read = parseJudge(text, questions)
  if ('failed' in read) return { profile, items: [], average: null, failed: read.failed, raw: text.slice(0, 1500) }
  const items = read.items.map((item, i) => (asked[i]!.standing ? { ...item, standing: asked[i]!.standing } : item))
  return { profile, items, average: items.reduce((n, item) => n + item.score, 0) / items.length }
}
