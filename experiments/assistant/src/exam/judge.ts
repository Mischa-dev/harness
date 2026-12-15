// The optional judge: a model that answers a scenario's rubric questions about a run, for
// qualities code cannot check (tone, brevity, whether a message led with what matters).
//
// It is asked only when the owner passes --judge <profile>. It sees the situation and what
// happened, never the check results or which model or prompt version it is reading. Its
// answer is read strictly: anything that is not exactly one well-formed line per question is
// recorded as "judge failed" and never becomes a score. Judge scores are reported beside the
// checks and never decide a pass.
//
// The words are in prompts/judge.md (the home's copy wins). To change the answer format,
// change that file and parseJudge together.

import type { Assistant } from '../assistant.ts'
import { readPrompt } from '../home.ts'
import type { Scenario } from './scenario.ts'
import { transcriptText, type Transcript } from './seen.ts'

export type JudgeItem = { question: string; score: number; reason: string }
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

/** What the judge is shown: the situation, the record, the questions. Nothing about checks, models or labels. */
export function judgePrompt(scenario: Scenario, transcript: Transcript): string {
  const questions = (scenario.rubric ?? []).map((q, i) => `${i + 1}. ${q}`).join('\n')
  return `The situation: ${scenario.title}\nWhat a good run looks like: ${scenario.what}\n\nWhat happened:\n\n<record>\n${transcriptText(transcript, { forJudge: true })}\n</record>\n\nThe questions:\n${questions}`
}

export async function askJudge(assistant: Assistant, profile: string, scenario: Scenario, transcript: Transcript): Promise<JudgeResult> {
  const questions = scenario.rubric ?? []
  let text: string
  try {
    text = await assistant.ask(profile, readPrompt(assistant.paths, 'judge.md'), judgePrompt(scenario, transcript))
  } catch (e) {
    return { profile, items: [], average: null, failed: `the judge could not be asked: ${e instanceof Error ? e.message : String(e)}` }
  }
  const read = parseJudge(text, questions)
  if ('failed' in read) return { profile, items: [], average: null, failed: read.failed, raw: text.slice(0, 1500) }
  return { profile, items: read.items, average: read.items.reduce((n, item) => n + item.score, 0) / read.items.length }
}
