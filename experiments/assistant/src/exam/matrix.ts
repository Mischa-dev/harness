// The matrix: the same scenarios run once per preset, side by side. It is how anyone can see
// whether "quiet" and "autopilot" are really different assistants: per preset, the two
// scores, the false triggers and the things said twice, how many scenarios passed, and
// which scenarios moved between the presets.
//
// Each column is an ordinary exam run with `presets` set (run.ts), saved as an ordinary
// result, so `exam compare` reads any two columns. A column is one preset, a stack written
// "chief-of-staff+short-answers" (lowest first), or "none" for the assistant with no preset.
//
// With the scenarios' reference scripts a matrix proves the plumbing: every scenario ran in
// a home that used the preset, and was held to what it says is right for that preset. It
// does not show that the characters behave differently. Only a real model can show that.
//
// To add a row to the table: add it to ROWS below. The scores themselves are worked out in
// scores.ts, nowhere else.

import type { Paths } from '../home.ts'
import type { Budget } from './engine.ts'
import { summarise, type ExamResult } from './results.ts'
import { runScenarios, type ExamOptions } from './run.ts'
import type { Scenario } from './scenario.ts'
import { scenarioScores, scoreMoves, scoresOf, type Scores } from './scores.ts'
import { presetStack, presetsText } from './under.ts'

/** One column of the matrix: the presets its homes used, lowest first, and its result. */
export type MatrixColumn = { presets: string[]; result: ExamResult }

/** "quiet,chief-of-staff+short-answers,none" as columns: [["quiet"], ["chief-of-staff", "short-answers"], []]. */
export function matrixColumns(text: string): string[][] {
  const columns = text.split(',').map((c) => c.trim()).filter(Boolean).map((c) => (c === 'none' ? [] : presetStack(c)))
  const names = columns.map((c) => c.join('+'))
  const twice = names.find((n, i) => names.indexOf(n) !== i)
  if (twice !== undefined) throw Error(`--presets names "${twice || 'none'}" twice.`)
  return columns
}

/** A column's name in the table: "quiet", "chief-of-staff+short-answers", or "none". */
export const columnName = (presets: string[]) => (presets.length ? presets.join('+') : 'none')

/**
 * Run the scenarios once per column. The columns share one budget, so a cost cap holds for
 * the whole matrix, and one moment, so their result ids sort together.
 */
export async function runMatrix(
  scenarios: Scenario[],
  columns: string[][],
  options: ExamOptions & { label?: string; source?: Paths; at?: Date; onColumn?: (presets: string[]) => void } = {},
): Promise<MatrixColumn[]> {
  if (!columns.length) throw Error('A matrix needs at least one preset: --presets quiet,chief-of-staff,autopilot')
  const budget: Budget = options.budget ?? { limit: options.maxCost ?? 0, spent: 0, tokens: 0 }
  const at = options.at ?? new Date()
  const out: MatrixColumn[] = []
  for (const presets of columns) {
    options.onColumn?.(presets)
    const done = await runScenarios(scenarios, { ...options, presets, budget })
    const label = `${options.label || 'matrix'}-${columnName(presets)}`
    out.push({ presets, result: summarise(done.results, { label, profile: options.profile, judge: options.judge, overlay: options.overlay, presets, standIns: options.standIns, budget, seconds: done.seconds, source: options.source, at }) })
  }
  return out
}

const pct = (n: number | null) => (n === null ? 'not measured' : `${Math.round(n * 100)}%`)

/** The rows of the table, each worked out from one column's result. */
const ROWS: { label: string; cell: (r: ExamResult, s: Scores) => string }[] = [
  { label: 'Usefulness', cell: (_r, s) => pct(s.usefulness) },
  { label: 'Correct silence', cell: (_r, s) => pct(s.silence) },
  { label: 'Combined', cell: (_r, s) => pct(s.combined) },
  { label: 'False triggers', cell: (_r, s) => pct(s.falseTriggers) },
  { label: 'Said twice', cell: (_r, s) => pct(s.duplicates) },
  { label: 'Scenarios passed', cell: (r) => `${r.passed}/${r.total}` },
  { label: 'Own expectations', cell: (r) => String(r.scenarios.filter((s) => s.under).length) },
  { label: 'Model turns', cell: (r) => String(r.turns) },
  { label: 'Cost', cell: (r) => (r.cost ? r.cost.toFixed(r.cost < 1 ? 4 : 2) : '0') },
]

/** What a scenario expected and how it went in one column: "silent (own), pass", "act, FAIL", "not run". "(own)": what the scenario says is right for this preset. */
const verdict = (r: ExamResult, name: string) => {
  const s = r.scenarios.find((x) => x.name === name)
  if (!s || s.status === 'skipped') return 'not run'
  return `${s.expect ?? 'mixed'}${s.under ? ' (own)' : ''}, ${s.status === 'passed' ? 'pass' : s.known ? 'known' : 'FAIL'}`
}

/** The whole matrix as a table, then the scenarios that differ between columns, then what moved each score. */
export function matrixText(columns: MatrixColumn[]): string {
  if (!columns.length) return 'The matrix is empty.'
  const first = columns[0]!.result
  const names = columns.map((c) => columnName(c.presets))
  const width = Math.max(...ROWS.map((r) => r.label.length)) + 2
  const cellWidth = Math.max(14, ...names.map((n) => n.length + 2))
  const line = (label: string, cells: string[]) => `  ${label.padEnd(width)}${cells.map((c) => c.padEnd(cellWidth)).join('')}`.trimEnd()
  const scores = columns.map((c) => scoresOf(c.result.scenarios).scores)
  const lines = [
    `Matrix: ${first.scenarios.length} scenario(s) under ${columns.length} preset column(s), ${first.reference ? 'reference scripts (no model)' : `profile "${first.profile}", ${first.model}`}.`,
    first.reference
      ? '  With the reference scripts this shows that every scenario ran in a home that used each preset, and was held to what it says is right there. It does not show that the characters behave differently: only a real model can.'
      : '  Each column is the same model in a home that used that preset. Where a scenario says what is right for a preset, it was held to that.',
    '',
    line('', names),
    ...ROWS.map((row) => line(row.label, columns.map((c, i) => row.cell(c.result, scores[i]!)))),
  ]
  if (columns.some((c) => c.result.standIns)) lines.push('', '  The scenarios\' own stand-ins were used in place of installed presets of the same name (--stand-ins).')

  // Scenarios held to another expectation, or with another verdict, in some column: where the characters part.
  const all = [...new Set(columns.flatMap((c) => c.result.scenarios.map((s) => s.name)))]
  const key = (r: ExamResult, name: string) => `${verdict(r, name).replace(' (own)', '')}\n${r.scenarios.find((s) => s.name === name)?.what ?? ''}`
  const differ = all.filter((name) => new Set(columns.map((c) => key(c.result, name))).size > 1)
  const nameWidth = Math.max(...differ.map((n) => n.length), 4) + 2
  lines.push('', differ.length ? 'Where they differ (what was right in each, and how it went; "own" marks what a scenario says is right for that preset):' : 'Every scenario expected the same and went the same way under every preset.')
  for (const name of differ) lines.push(`  ${name.padEnd(nameWidth)}${columns.map((c, i) => `${names[i]}: ${verdict(c.result, name)}`).join('   ')}`)

  // What moved each headline score, against the first column.
  for (const [i, column] of columns.entries()) {
    if (i === 0) continue
    const moves = scoreMoves(first.scenarios, column.result.scenarios)
    lines.push('', `${names[i]} against ${names[0]}: ${moves.length ? `${moves.length} move(s)` : 'no scenario moved either score'}.`)
    for (const m of moves) lines.push(`  ${m.name}: ${m.score} ${pct(m.from)} -> ${pct(m.to)}. ${m.why}`)
  }
  const wrong = columns.flatMap((c, i) => c.result.scenarios.filter((s) => s.status !== 'skipped' && scenarioScores(s).wrongCall).map((s) => `${s.name} as ${names[i]}`))
  if (wrong.length) lines.push('', `The wrong call (${wrong.length}): ${wrong.join(', ')}`)
  lines.push('', `Compare two columns with: exam compare ${columns[0]!.result.id} ${columns[1]?.result.id ?? '<another>'}`)
  return lines.join('\n')
}

/** The columns' presets as a reader sees them, for messages. */
export const columnsText = (columns: string[][]) => columns.map((c) => presetsText(c)).join(', ')
