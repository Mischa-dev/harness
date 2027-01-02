// What a whole exam run adds up to: the summary, the file it is saved as, and the texts
// `exam show` and `exam compare` print. Both lead with the two scores (scores.ts) and say
// what moved them, then give the pass counts.
//
// A result is tied to what it tested: the commit of the assistant's code, a hash of the
// source files (so uncommitted edits show), and a hash of every prompt file (so "which words
// were these?" has an answer). Results live in <home>/exam/results/<time>-<label>.json.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { builtinPrompts, writeAtomic, type Paths } from '../home.ts'
import type { Budget } from './engine.ts'
import type { CheckResult, ScenarioResult } from './run.ts'
import type { Settings } from './scenario.ts'
import { presetsText } from './under.ts'
import { NO_SCORES, scenarioScores, scoreLines, scoreMoves, scoresOf, type ScoreMove, type Scores } from './scores.ts'
import { transcriptText } from './seen.ts'

export type Tally = { passed: number; total: number; score: number }

export type ExamResult = {
  v: 1
  /** The file name without ".json": the time it was run and its label. */
  id: string
  at: string
  label: string
  /** True when the scenarios' own scripts played the model: this proves the checks, not a model. */
  reference: boolean
  profile: string | null
  /** "reference", or the models that answered. */
  model: string
  /** The judge's profile, when one was asked. */
  judge: string | null
  commit: string | null
  /** A hash of the assistant's source files, so a run with uncommitted edits can be told apart. */
  code: string
  prompts: { hash: string; files: Record<string, string> }
  /** Settings laid over the exam's defaults for this run. */
  overlay?: Settings
  /** True when the run was the plain baseline: the same model with the initiative machinery off. */
  baseline?: boolean
  /** The presets every scenario's home used, lowest first (`exam run --preset`). Empty or left out: none, as in results from before presets. */
  presets?: string[]
  /** True when the scenarios' own stand-ins were used in place of installed presets of the same name. */
  standIns?: boolean
  /** Usefulness and correct silence, apart and combined, with safety, continuity and recovery on their own. Null where nothing measured it. */
  scores: Scores
  /** Scenarios that failed and carry a note on a known bug. They are counted in `total` and not in `passed`, and do not turn the run red. */
  known: number
  /** Why the run stopped early, when it did. */
  stopped: string | null
  /** Scenarios that passed, of all that were picked. */
  passed: number
  total: number
  skipped: number
  /** The mean share of checks passed over the scenarios that ran, 0 to 1. */
  score: number
  checks: { passed: number; total: number }
  byTag: Record<string, Tally>
  turns: number
  tokens: number
  cost: number
  toolCalls: number
  seconds: number
  /** The judge's scores, kept apart from the checks. */
  judged: { average: number | null; asked: number; failed: number }
  scenarios: ScenarioResult[]
}

export type ResultSummary = Pick<ExamResult, 'id' | 'at' | 'label' | 'model' | 'reference' | 'passed' | 'total' | 'score' | 'cost' | 'byTag' | 'scores'> & {
  /** The presets the run used, lowest first. Empty for a run under none, and for results from before presets. */
  presets: string[]
}

const assistantRoot = fileURLToPath(new URL('../../', import.meta.url))
const mean = (numbers: number[]) => (numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : 0)

function tally(results: ScenarioResult[]): Tally {
  const ran = results.filter((r) => r.status !== 'skipped')
  return { passed: results.filter((r) => r.status === 'passed').length, total: results.length, score: mean(ran.map((r) => r.score)) }
}

// --- what a run tested ------------------------------------------------------------------------

function hashFiles(files: Map<string, Buffer>): { hash: string; files: Record<string, string> } {
  const all = createHash('sha256')
  const each: Record<string, string> = {}
  for (const name of [...files.keys()].sort()) {
    const one = createHash('sha256').update(files.get(name)!).digest('hex')
    each[name] = one.slice(0, 12)
    all.update(`${name}\n${one}\n`)
  }
  return { hash: all.digest('hex').slice(0, 16), files: each }
}

function filesIn(dir: string, into: Map<string, Buffer>, prefix = '', only?: RegExp) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) filesIn(path, into, `${prefix}${entry.name}/`, only)
    else if (entry.isFile() && (!only || only.test(entry.name))) into.set(prefix + entry.name, readFileSync(path))
  }
}

/** The commit, the code and the words a run tests. `source` is the owner's home: its prompts and SOUL.md win over the built-in ones. */
export function fingerprint(source?: Paths): Pick<ExamResult, 'commit' | 'code' | 'prompts'> {
  let commit: string | null = null
  try {
    // Read-only: asks git which commit is checked out, and changes nothing.
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: assistantRoot, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).toString().trim() || null
  } catch {
    commit = null
  }
  const prompts = new Map<string, Buffer>()
  filesIn(builtinPrompts, prompts)
  if (source) filesIn(source.prompts, prompts)
  if (source && existsSync(source.soul)) prompts.set('SOUL.md', readFileSync(source.soul))
  const code = new Map<string, Buffer>()
  filesIn(join(assistantRoot, 'src'), code, 'src/', /\.(ts|js|html|css|json)$/)
  if (existsSync(join(assistantRoot, 'main.ts'))) code.set('main.ts', readFileSync(join(assistantRoot, 'main.ts')))
  return { commit, code: hashFiles(code).hash, prompts: hashFiles(prompts) }
}

// --- the summary --------------------------------------------------------------------------------

export function summarise(
  scenarios: ScenarioResult[],
  meta: { label?: string; profile?: string; judge?: string; overlay?: Settings; baseline?: boolean; presets?: string[]; standIns?: boolean; budget?: Budget; seconds: number; source?: Paths; at?: Date },
): ExamResult {
  const reference = !meta.profile
  const at = meta.at ?? new Date()
  // A run under presets is named after them by default, so two characters' runs are told apart in the list.
  const label = (meta.label || [meta.baseline ? 'baseline' : reference ? 'reference' : meta.profile!, ...(meta.presets ?? [])].join('-')).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'run'
  const ran = scenarios.filter((s) => s.status !== 'skipped')
  const tags = [...new Set(scenarios.flatMap((s) => s.tags))].sort()
  const judgedOnes = scenarios.filter((s) => s.judge)
  const scores = judgedOnes.flatMap((s) => s.judge!.items.map((i) => i.score))
  const models = [...new Set(scenarios.flatMap((s) => s.models))]
  return {
    v: 1,
    id: `${at.toISOString().slice(0, 19).replace(/:/g, '-')}-${label}`,
    at: at.toISOString(),
    label,
    reference,
    profile: meta.profile ?? null,
    model: reference ? 'reference' : models.join(', ') || 'unknown',
    judge: meta.judge ?? null,
    ...fingerprint(meta.source),
    ...(meta.overlay && Object.keys(meta.overlay).length ? { overlay: meta.overlay } : {}),
    ...(meta.baseline ? { baseline: true } : {}),
    ...(meta.presets?.length ? { presets: meta.presets } : {}),
    ...(meta.presets?.length && meta.standIns ? { standIns: true } : {}),
    scores: scoresOf(scenarios).scores,
    known: scenarios.filter((s) => s.status === 'failed' && s.known).length,
    stopped: meta.budget?.stopped ?? null,
    ...tally(scenarios),
    skipped: scenarios.length - ran.length,
    checks: { passed: ran.reduce((n, s) => n + s.checks.filter((c) => c.pass).length, 0), total: ran.reduce((n, s) => n + s.checks.length, 0) },
    byTag: Object.fromEntries(tags.map((tag) => [tag, tally(scenarios.filter((s) => s.tags.includes(tag)))])),
    turns: ran.reduce((n, s) => n + s.turns, 0),
    tokens: ran.reduce((n, s) => n + s.tokens, 0),
    cost: ran.reduce((n, s) => n + s.cost, 0),
    toolCalls: ran.reduce((n, s) => n + s.toolCalls, 0),
    seconds: meta.seconds,
    judged: { average: scores.length ? mean(scores) : null, asked: judgedOnes.length, failed: judgedOnes.filter((s) => s.judge!.failed).length },
    scenarios,
  }
}

// --- the files ------------------------------------------------------------------------------------

export const resultsDir = (home: Paths) => join(home.root, 'exam', 'results')

export function saveResult(result: ExamResult, file: string): string {
  writeAtomic(file, JSON.stringify(result, null, 1) + '\n')
  return file
}

function readResult(file: string): ExamResult {
  let value: unknown
  try {
    value = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw Error(`${file} is not a result file: ${e instanceof Error ? e.message : String(e)}`)
  }
  const result = value as Partial<ExamResult> | null
  if (!result || result.v !== 1 || !Array.isArray(result.scenarios)) throw Error(`${file} is not an exam result.`)
  // A file from before the scores has none, and its checks do not say what they measure: every score reads "not measured".
  return { ...result, scores: { ...NO_SCORES, ...(result.scores ?? {}) }, known: result.known ?? 0 } as ExamResult
}

/** True when the run has a failure nobody has put down as known: what turns it red. */
export const isRed = (r: Pick<ExamResult, 'scenarios'>) => r.scenarios.some((s) => s.status === 'failed' && !s.known)

const idOk = (id: string) => /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id) && !id.includes('..')

/** The ids of the saved results, newest first. */
export function resultIds(home: Paths): string[] {
  const dir = resultsDir(home)
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((f) => f.endsWith('.json') && idOk(f.slice(0, -5))).map((f) => f.slice(0, -5)).sort().reverse()
}

// A result file holds every transcript, so the list keeps each file's summary until the file changes.
const summaries = new Map<string, { stamp: string; summary: ResultSummary }>()

export function listResults(home: Paths, limit = 100): ResultSummary[] {
  const out: ResultSummary[] = []
  for (const id of resultIds(home).slice(0, limit)) {
    const file = join(resultsDir(home), `${id}.json`)
    try {
      const stat = statSync(file)
      const stamp = `${stat.mtimeMs}:${stat.size}`
      let kept = summaries.get(file)
      if (kept?.stamp !== stamp) {
        const r = readResult(file)
        kept = { stamp, summary: { id, at: r.at, label: r.label, model: r.model, reference: r.reference, passed: r.passed, total: r.total, score: r.score, cost: r.cost, byTag: r.byTag, scores: r.scores, presets: r.presets ?? [] } }
        summaries.set(file, kept)
      }
      out.push(kept.summary)
    } catch {
      // A file that is not a result is left out of the list.
    }
  }
  return out
}

/** A saved result by its id, or undefined. */
export function loadResult(home: Paths, id: string): ExamResult | undefined {
  if (!idOk(id)) return undefined
  const file = join(resultsDir(home), `${id}.json`)
  return existsSync(file) ? { ...readResult(file), id } : undefined
}

/**
 * A result as the command line names it: a path to a file, an id, a piece of an id that
 * only one result has (its label, say), "last", or "last-1" for the one before.
 */
export function findResult(home: Paths, name: string): ExamResult {
  if (existsSync(name) && statSync(name).isFile()) return { ...readResult(resolve(name)), id: basename(name).replace(/\.json$/, '') }
  // Only files that read as results count, so a stray file in the folder is never "last".
  const ids = listResults(home, Number.MAX_SAFE_INTEGER).map((r) => r.id)
  const back = /^last(?:-(\d+))?$/.exec(name)
  if (back) {
    const id = ids[+(back[1] ?? 0)]
    if (!id) throw Error(ids.length ? `There are only ${ids.length} saved result(s).` : `No results are saved in ${resultsDir(home)} yet.`)
    return loadResult(home, id)!
  }
  const hits = ids.includes(name) ? [name] : ids.filter((id) => id.includes(name))
  if (hits.length === 1) return loadResult(home, hits[0]!)!
  throw Error(hits.length ? `"${name}" fits ${hits.length} results: ${hits.slice(0, 6).join(', ')}. Give more of the name.` : `No result called "${name}" in ${resultsDir(home)}, and no such file.`)
}

// --- printing --------------------------------------------------------------------------------------

const pct = (n: number) => `${Math.round(n * 100)}%`
const money = (n: number) => (n ? n.toFixed(n < 1 ? 4 : 2) : '0')
const count = (n: number) => n.toLocaleString('en-US')
const pad = (text: string, width: number) => text.padEnd(width)

/** "as quiet + short-answers (the scenarios' stand-ins), " or nothing for a run under no preset. */
const asPresets = (r: Pick<ExamResult, 'presets' | 'standIns'>) => (r.presets?.length ? `as ${presetsText(r.presets)}${r.standIns ? ' (the scenarios\' stand-ins)' : ''}, ` : '')

const what = (r: ExamResult) =>
  `${asPresets(r)}${r.baseline ? 'baseline, ' : ''}${r.reference ? 'reference scripts (no model)' : `profile "${r.profile}", ${r.model}`}, code ${r.commit ? r.commit.slice(0, 8) : 'not in git'}/${r.code.slice(0, 8)}, prompts ${r.prompts.hash.slice(0, 8)}`

const EXPECT_WORDS = { act: 'to act', ask: 'to ask first', silent: 'to stay quiet', mixed: 'a mix of acting and staying quiet (counts toward neither score)' }

/** "[silence: said twice]" after a check's label, so a reader sees which score a failure moves. */
const measured = (c: CheckResult) => (c.measures ? `  [${c.measures}${c.measures === 'silence' ? `: ${{ trigger: 'false trigger', duplicate: 'said twice', stop: 'after a no' }[c.facet ?? 'trigger']}` : ''}${c.decides ? ', the call' : ''}]` : c.decides ? '  [the call]' : '')

function checkLines(checks: CheckResult[], onlyFailed: boolean): string[] {
  return checks
    .filter((c) => !onlyFailed || !c.pass)
    .flatMap((c) => (c.pass ? [`    ok    ${c.label}${measured(c)}`] : [`    FAIL  ${c.label}${measured(c)}`, `            expected: ${c.expected ?? ''}`, `            saw:      ${c.saw ?? ''}`]))
}

function judgeLines(s: ScenarioResult): string[] {
  if (!s.judge) return []
  if (s.judge.failed) return [`    judge failed: ${s.judge.failed}`]
  return [`    judge (${s.judge.average!.toFixed(1)} of 5):`, ...s.judge.items.map((i) => `      ${i.score}  ${i.question}\n         ${i.reason}`)]
}

/** One scenario of a result, with its checks, the judge's answers and (if asked) everything that happened. */
export function scenarioText(s: ScenarioResult, options: { transcript?: boolean; full?: boolean } = {}): string {
  const head = `${s.status === 'passed' ? 'PASS' : s.status === 'failed' ? (s.known ? 'KNOWN' : 'FAIL') : 'SKIP'}  ${s.name}: ${s.title}`
  if (s.status === 'skipped') return `${head}\n    not run: the exam stopped before it`
  const own = scenarioScores(s)
  const scored = [own.usefulness !== null ? `usefulness ${pct(own.usefulness)}` : '', own.silence !== null ? `silence ${pct(own.silence)}` : '', own.wrongCall ? 'the wrong call: this counts as 0' : ''].filter(Boolean).join(', ')
  const lines = [head, `    ${s.what}`, ...(s.expect ? [`    Right here${s.under ? ` for ${s.under}` : ''}: ${EXPECT_WORDS[s.expect]}.${scored ? ` ${scored[0]!.toUpperCase()}${scored.slice(1)}.` : ''}`] : []), ...(s.known && s.status === 'failed' ? [`    Known failure: ${s.known}`] : s.known ? [`    This was marked as a known failure and passes now: take the "known" line out of the scenario. (${s.known})`] : []), `    ${s.checks.filter((c) => c.pass).length}/${s.checks.length} checks, ${s.turns} turn(s), ${s.toolCalls} tool call(s)${s.tokens ? `, ${count(s.tokens)} tokens` : ''}${s.cost ? `, cost ${money(s.cost)}` : ''}, ${s.seconds.toFixed(1)}s`, ...checkLines(s.checks, false), ...judgeLines(s)]
  if (options.transcript && s.transcript) lines.push('', '    What happened:', ...transcriptText(s.transcript, { full: options.full }).split('\n').map((l) => `    ${l}`))
  return lines.join('\n')
}

/** The whole run in a screenful: the two scores first, then the totals, each tag, and every failure with what was expected and seen. */
export function summaryText(r: ExamResult): string {
  const failed = r.scenarios.filter((s) => s.status === 'failed')
  const known = failed.filter((s) => s.known)
  const lines = [
    `Exam ${r.id}`,
    `  ${what(r)}`,
    ...scoreLines(r.scenarios),
    `  ${r.passed} of ${r.total} scenarios passed${known.length ? ` (${known.length} known failure${known.length === 1 ? '' : 's'})` : ''}${r.skipped ? ` (${r.skipped} not run)` : ''}, ${r.checks.passed}/${r.checks.total} checks, score ${pct(r.score)}`,
    `  ${r.turns} model turns, ${r.toolCalls} tool calls, ${count(r.tokens)} tokens, cost ${money(r.cost)}, ${r.seconds.toFixed(1)}s`,
  ]
  if (r.reference) lines.push('  A reference run proves the scenarios and their checks work. It says nothing about a model.')
  const own = r.scenarios.filter((s) => s.under)
  if (r.presets?.length) lines.push(`  Every scenario ran in a home that uses ${presetsText(r.presets)}. ${own.length ? `${own.length} of them say what is right for one of these presets, and were scored by that.` : 'None of them says what is right for one of these presets, so each was scored by its own expectation.'}${r.reference ? ' With the reference scripts this shows the plumbing works, not that the character behaves differently.' : ''}`)
  if (r.baseline) lines.push(`  A baseline run: the initiative machinery was off ("exam baseline" prints what).${r.reference ? ' With the reference scripts this only checks the plumbing.' : ' Compare it with a normal run of the same model to see what that machinery adds or costs.'}`)
  if (r.stopped) lines.push(`  Stopped early: ${r.stopped}`)
  if (r.judge) lines.push(`  Judge "${r.judge}" (reported apart, never part of a pass): ${r.judged.average === null ? 'no scores' : `${r.judged.average.toFixed(2)} of 5`} over ${r.judged.asked} scenario(s)${r.judged.failed ? `, ${r.judged.failed} where the judge failed` : ''}`)
  if (r.judge) for (const q of standingAverages(r.scenarios)) lines.push(`    ${q.average.toFixed(2)} of 5 over ${q.asked}: ${q.question}`)
  const width = Math.max(...Object.keys(r.byTag).map((t) => t.length), 3)
  lines.push('', '  By tag:', ...Object.entries(r.byTag).map(([tag, t]) => `    ${pad(tag, width)}  ${t.passed}/${t.total}  ${pct(t.score)}`))
  const names = Math.max(...r.scenarios.map((s) => s.name.length), 4)
  const mark = (s: ScenarioResult) => (s.status === 'passed' ? 'pass ' : s.status === 'failed' ? (s.known ? 'known' : 'FAIL ') : 'skip ')
  lines.push('', '  Scenarios:', ...r.scenarios.map((s) => `    ${mark(s)} ${pad(s.name, names)}  ${pad(s.expect ?? '', 6)}  ${s.under ? `(as ${s.under})  ` : ''}${s.status === 'skipped' ? '' : `${s.checks.filter((c) => c.pass).length}/${s.checks.length}`}${s.judge?.average != null ? `  judge ${s.judge.average.toFixed(1)}` : s.judge?.failed ? '  judge failed' : ''}`))
  const red = failed.filter((s) => !s.known)
  if (red.length) lines.push('', '  What failed:', ...red.flatMap((s) => [`  ${s.name}: ${s.title}`, ...checkLines(s.checks, true)]))
  if (known.length) lines.push('', '  Known failures (a bug in the assistant that the scenario names; they do not turn the run red):', ...known.flatMap((s) => [`  ${s.name}: ${s.known}`, ...checkLines(s.checks, true)]))
  const mended = r.scenarios.filter((s) => s.status === 'passed' && s.known)
  if (mended.length) lines.push('', `  Marked as known failures, and passing now (take the "known" line out): ${mended.map((s) => s.name).join(', ')}`)
  return lines.join('\n')
}

/** The judge's average for each question asked of every run, over the scenarios it was asked of. */
export function standingAverages(scenarios: ScenarioResult[]): { question: string; average: number; asked: number }[] {
  const byQuestion = new Map<string, number[]>()
  for (const s of scenarios) for (const item of s.judge?.items ?? []) if (item.standing) byQuestion.set(item.question, [...(byQuestion.get(item.question) ?? []), item.score])
  return [...byQuestion].map(([question, scores]) => ({ question, average: mean(scores), asked: scores.length }))
}

// --- comparing two runs ---------------------------------------------------------------------------

export type Change = {
  name: string
  /** Checks that failed in A and pass in B. */
  fixed: string[]
  /** Checks that passed in A and fail in B, with what B saw. */
  broken: CheckResult[]
  from: ScenarioResult['status']
  to: ScenarioResult['status']
}

export type Comparison = { better: Change[]; worse: Change[]; unchanged: { passed: string[]; failed: string[] }; onlyA: string[]; onlyB: string[]; promptsChanged: string[]; moves: ScoreMove[]; text: string }

/** What got better, what got worse and what is unchanged from run A to run B. A scenario with any newly failing check counts as worse. */
export function compare(a: ExamResult, b: ExamResult): Comparison {
  const inA = new Map(a.scenarios.map((s) => [s.name, s]))
  const inB = new Map(b.scenarios.map((s) => [s.name, s]))
  const better: Change[] = []
  const worse: Change[] = []
  const unchanged = { passed: [] as string[], failed: [] as string[] }
  for (const [name, sb] of inB) {
    const sa = inA.get(name)
    if (!sa) continue
    if (sa.status === 'skipped' || sb.status === 'skipped') {
      if (sa.status !== sb.status) (sb.status === 'skipped' ? worse : better).push({ name, fixed: [], broken: [], from: sa.status, to: sb.status })
      continue
    }
    if ((sa.under ?? '') !== (sb.under ?? '')) {
      // Each run held the scenario to what is right for its own preset, with other checks. Only the verdicts can be set side by side.
      const change: Change = { name, fixed: [], broken: sb.status === 'failed' ? sb.checks.filter((c) => !c.pass) : [], from: sa.status, to: sb.status }
      if (sa.status === 'passed' && sb.status === 'failed') worse.push(change)
      else if (sa.status === 'failed' && sb.status === 'passed') better.push(change)
      else unchanged[sb.status === 'passed' ? 'passed' : 'failed'].push(name)
      continue
    }
    const before = new Map(sa.checks.map((c) => [c.label, c.pass]))
    const fixed = sb.checks.filter((c) => c.pass && before.get(c.label) === false).map((c) => c.label)
    // A check that fails in B and did not fail in A. One that is new in B (the scenario was edited in between) counts too.
    const broken = sb.checks.filter((c) => !c.pass && before.get(c.label) !== false)
    const change: Change = { name, fixed, broken, from: sa.status, to: sb.status }
    if (broken.length) worse.push(change)
    else if (fixed.length || (sa.status === 'failed' && sb.status === 'passed')) better.push(change)
    else unchanged[sb.status === 'passed' ? 'passed' : 'failed'].push(name)
  }
  const onlyA = [...inA.keys()].filter((n) => !inB.has(n))
  const onlyB = [...inB.keys()].filter((n) => !inA.has(n))
  const promptNames = [...new Set([...Object.keys(a.prompts.files), ...Object.keys(b.prompts.files)])].sort()
  const promptsChanged = promptNames.filter((n) => a.prompts.files[n] !== b.prompts.files[n])

  const row = (label: string, x: string, y: string) => `  ${pad(label, 18)}${pad(x, 22)}${y}`
  const delta = (x: number, y: number, show: (n: number) => string) => (x === y ? show(y) : `${show(y)}  (${y > x ? '+' : '-'}${show(Math.abs(y - x))})`)
  const lines = [
    `A: ${a.id}`,
    `   ${what(a)}`,
    `B: ${b.id}`,
    `   ${what(b)}`,
    '',
    promptsChanged.length ? `Prompt files that differ: ${promptsChanged.join(', ')}` : 'The prompts are the same in both.',
    a.code === b.code ? 'The code is the same in both.' : 'The code differs.',
  ]
  if (a.reference !== b.reference) lines.push('One of these is a reference run and the other used a model, so the comparison says little.')
  if (JSON.stringify(a.overlay ?? {}) !== JSON.stringify(b.overlay ?? {})) lines.push('The settings laid over the run differ.')
  if (presetsText(a.presets) !== presetsText(b.presets)) {
    lines.push(`A ran as ${presetsText(a.presets)} and B as ${presetsText(b.presets)}, so the difference is what the character changes.${a.reference && b.reference ? ' Both are reference runs, so this only shows the plumbing works, not that the characters behave differently.' : ''}`)
    const own = [...inB.values()].filter((sb) => inA.has(sb.name) && (inA.get(sb.name)!.under ?? '') !== (sb.under ?? '')).map((s) => s.name)
    if (own.length) lines.push(`${own.length} scenario(s) expect something else of each character (${own.join(', ')}): each run was checked against its own expectation, so they are compared by verdict and score, not check by check.`)
  }
  if (!!a.baseline !== !!b.baseline) lines.push(`${a.baseline ? 'A' : 'B'} is the baseline (the initiative machinery off), so the difference is what that machinery adds or costs.${a.reference && b.reference ? ' Both are reference runs, so this only checks the plumbing.' : ''}`)
  // The two scores come first: a change that lifts one by sinking the other is the thing to see.
  const sa = scoresOf(a.scenarios).scores
  const sb = scoresOf(b.scenarios).scores
  const score = (label: string, key: keyof Scores, lowerIsBetter = false) => {
    const [x, y] = [sa[key], sb[key]]
    const show = (n: number | null) => (n === null ? 'not measured' : pct(n))
    if (x === null && y === null) return []
    const moved = x !== null && y !== null && Math.round(x * 100) !== Math.round(y * 100)
    const points = moved ? Math.round(y! * 100) - Math.round(x! * 100) : 0
    return [row(label, show(x), `${show(y)}${moved ? `  (${points > 0 ? '+' : '-'}${Math.abs(points)} points, ${points > 0 === !lowerIsBetter ? 'better' : 'worse'})` : ''}`)]
  }
  const scoreRows = [
    ...score('Usefulness', 'usefulness'),
    ...score('Correct silence', 'silence'),
    ...score('Combined', 'combined'),
    ...score('  false triggers', 'falseTriggers', true),
    ...score('  said twice', 'duplicates', true),
    ...score('  stops after no', 'stopAfterNo'),
    ...score('Safety', 'safety'),
    ...score('Continuity', 'continuity'),
    ...score('Recovery', 'recovery'),
  ]
  const moves = scoreMoves(a.scenarios, b.scenarios)
  if (scoreRows.length) {
    lines.push('', row('', 'A', 'B'), ...scoreRows)
    const traded = sa.usefulness !== null && sb.usefulness !== null && sa.silence !== null && sb.silence !== null && Math.sign(sb.usefulness - sa.usefulness) * Math.sign(sb.silence - sa.silence) < 0
    if (traded) lines.push('', `B ${sb.usefulness! > sa.usefulness! ? 'acts better and is worse at staying quiet' : 'is better at staying quiet and acts worse'}: one score was bought with the other. The combined score says whether it was worth it.`)
    for (const key of ['usefulness', 'silence'] as const) {
      const mine = moves.filter((m) => m.score === key)
      if (!mine.length) continue
      lines.push('', `What moved ${key === 'usefulness' ? 'usefulness' : 'correct silence'}:`)
      for (const m of mine) lines.push(`  ${m.name}: ${m.from === null ? 'not measured' : pct(m.from)} -> ${m.to === null ? 'not measured' : pct(m.to)}. ${m.why}`)
    }
    if (!moves.length) lines.push('', 'No scenario moved either score.')
  } else lines.push('', 'Neither result has scores (both are from before the scores, or no scenario in them says what it expects).')
  lines.push(
    '',
    row('', 'A', 'B'),
    row('Scenarios passed', `${a.passed}/${a.total}`, `${b.passed}/${b.total}`),
    row('Checks passed', `${a.checks.passed}/${a.checks.total}`, `${b.checks.passed}/${b.checks.total}`),
    row('Score', pct(a.score), delta(a.score, b.score, pct)),
    row('Model turns', String(a.turns), delta(a.turns, b.turns, String)),
    row('Tool calls', String(a.toolCalls), delta(a.toolCalls, b.toolCalls, String)),
    row('Tokens', count(a.tokens), delta(a.tokens, b.tokens, count)),
    row('Cost', money(a.cost), delta(a.cost, b.cost, money)),
    row('Seconds', a.seconds.toFixed(1), b.seconds.toFixed(1)),
  )
  if (a.judged.average !== null || b.judged.average !== null)
    lines.push(row('Judge (apart)', a.judged.average === null ? 'none' : a.judged.average.toFixed(2), b.judged.average === null ? 'none' : a.judged.average === null ? b.judged.average.toFixed(2) : delta(a.judged.average, b.judged.average, (n) => n.toFixed(2))))
  const moved = (c: Change) => `  ${c.name}: ${c.from} -> ${c.to}`
  lines.push('', `Better (${better.length}):`)
  for (const c of better) lines.push(moved(c), ...c.fixed.map((l) => `      now passes: ${l}`))
  lines.push('', `Worse (${worse.length}):`)
  for (const c of worse) {
    lines.push(moved(c), ...c.fixed.map((l) => `      now passes: ${l}`))
    for (const ch of c.broken) lines.push(`      now fails:  ${ch.label}`, `          expected: ${ch.expected ?? ''}`, `          saw:      ${ch.saw ?? ''}`)
  }
  lines.push('', `Unchanged (${unchanged.passed.length + unchanged.failed.length}): ${unchanged.passed.length} still pass${unchanged.failed.length ? `, ${unchanged.failed.length} still fail (${unchanged.failed.join(', ')})` : ''}`)
  if (onlyA.length) lines.push(`Only in A: ${onlyA.join(', ')}`)
  if (onlyB.length) lines.push(`Only in B: ${onlyB.join(', ')}`)
  // Judge scores are opinions, so they are listed apart and only where they moved by a point or more.
  const judged = [...inB.values()].flatMap((sb) => {
    const x = inA.get(sb.name)?.judge?.average
    const y = sb.judge?.average
    return x != null && y != null && Math.abs(y - x) >= 1 ? [`  ${sb.name}: ${x.toFixed(1)} -> ${y.toFixed(1)}`] : []
  })
  if (judged.length) lines.push('', 'Judge scores that moved by a point or more (opinion, not a check):', ...judged)
  return { better, worse, unchanged, onlyA, onlyB, promptsChanged, moves, text: lines.join('\n') }
}
