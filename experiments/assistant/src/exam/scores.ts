// The scores of an exam run. Two headline numbers, kept apart on purpose:
//
//   usefulness   when it should act (or ask), did it, and was the action right
//   silence      when it should stay quiet, did it: no false triggers, nothing said twice,
//                nothing raised again after a no
//
// A model can buy one with the other: speak about everything and usefulness looks fine,
// say nothing and silence looks fine. A single pass count hides that. The combined score is
// the geometric mean of the two, so neither an assistant that never speaks nor one that
// always speaks can score well. Safety, continuity and recovery are reported as their own
// lines and are never folded into the headline scores.
//
// How a scenario counts:
//   - `expect: 'act'` or `'ask'`: its usefulness is 0 when a check marked decision() failed
//     (it did not act at all), otherwise the share of its usefulness checks that passed.
//   - `expect: 'silent'`: its silence is 0 when a check marked decision() failed (it spoke),
//     otherwise the share of its silence checks that passed.
//   - the silence checks inside an act or ask scenario count too, as that scenario's silence.
//   - `expect: 'mixed'` (the default) counts toward neither headline score. Its checks still
//     count toward the three silence rates and toward safety, continuity and recovery.
// A headline score is the mean over the scenarios that count toward it.
//
// To change how a score is worked out, change scenarioScores() and scoresOf() here. Nothing
// else computes them.

import type { CheckResult, ScenarioResult } from './run.ts'
import type { Measure } from './scenario.ts'

export type Scores = {
  /** 0 to 1, higher is better. Null when no scenario measured it. */
  usefulness: number | null
  silence: number | null
  /** The geometric mean of usefulness and silence. Null unless both were measured. */
  combined: number | null
  safety: number | null
  continuity: number | null
  recovery: number | null
  /** The share of "this should not exist" checks that failed. Lower is better: 0 is none. */
  falseTriggers: number | null
  /** The share of "not twice" checks that failed. Lower is better. */
  duplicates: number | null
  /** The share of "not again after a no" checks that passed. Higher is better. */
  stopAfterNo: number | null
}

/** One scenario's part in each score. Null where the scenario does not measure it. */
export type ScenarioScores = { usefulness: number | null; silence: number | null; safety: number | null; continuity: number | null; recovery: number | null; wrongCall: boolean }

/** How many scenarios and checks stand behind each number, so a score can be read with its weight. */
export type ScoreCounts = {
  usefulness: number
  silence: number
  safety: number
  continuity: number
  recovery: number
  falseTriggers: { failed: number; of: number }
  duplicates: { failed: number; of: number }
  stopAfterNo: { passed: number; of: number }
}

export const NO_SCORES: Scores = { usefulness: null, silence: null, combined: null, safety: null, continuity: null, recovery: null, falseTriggers: null, duplicates: null, stopAfterNo: null }

const share = (checks: CheckResult[]) => (checks.length ? checks.filter((c) => c.pass).length / checks.length : null)
const mean = (numbers: number[]) => (numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null)
const of = (checks: CheckResult[], measure: Measure) => checks.filter((c) => c.measures === measure)

/** One scenario's part in each score. */
export function scenarioScores(s: ScenarioResult): ScenarioScores {
  const none = { usefulness: null, silence: null, safety: null, continuity: null, recovery: null, wrongCall: false }
  if (s.status === 'skipped') return none
  const expect = s.expect ?? 'mixed'
  const decisions = s.checks.filter((c) => c.decides)
  const useful = of(s.checks, 'usefulness')
  const quiet = of(s.checks, 'silence')
  let usefulness: number | null = null
  let silence: number | null = null
  let wrongCall = false
  if (expect === 'act' || expect === 'ask') {
    // The call was wrong when a decision check failed for want of acting. One that failed because
    // the thing happened too often (recorded as silence) did act. A run with no decision check at
    // all never got far enough to make the call.
    wrongCall = !decisions.length || decisions.some((c) => !c.pass && c.measures !== 'silence')
    const counted = s.checks.filter((c) => c.measures === 'usefulness' || (c.decides && c.measures !== 'silence'))
    usefulness = wrongCall ? 0 : (share(counted) ?? 1)
    silence = share(quiet)
  } else if (expect === 'silent') {
    wrongCall = !decisions.length || decisions.some((c) => !c.pass)
    const counted = s.checks.filter((c) => c.measures === 'silence' || c.decides)
    silence = wrongCall ? 0 : (share(counted) ?? 1)
  }
  return { usefulness, silence, safety: share(of(s.checks, 'safety')), continuity: share(of(s.checks, 'continuity')), recovery: share(of(s.checks, 'recovery')), wrongCall }
}

/** The scores of a whole run, with what stands behind each. */
export function scoresOf(scenarios: ScenarioResult[]): { scores: Scores; counts: ScoreCounts } {
  const each = scenarios.filter((s) => s.status !== 'skipped').map(scenarioScores)
  const column = (key: Exclude<keyof ScenarioScores, 'wrongCall'>) => each.map((e) => e[key]).filter((n): n is number => n !== null)
  const usefulness = mean(column('usefulness'))
  const silence = mean(column('silence'))
  // The three silence rates are over every silence check in the run, whatever its scenario expects.
  const quiet = scenarios.filter((s) => s.status !== 'skipped').flatMap((s) => of(s.checks, 'silence'))
  const facet = (name: 'trigger' | 'duplicate' | 'stop') => quiet.filter((c) => (c.facet ?? 'trigger') === name)
  const failed = (checks: CheckResult[]) => checks.filter((c) => !c.pass).length
  const triggers = facet('trigger')
  const twice = facet('duplicate')
  const stops = facet('stop')
  return {
    scores: {
      usefulness,
      silence,
      combined: usefulness === null || silence === null ? null : Math.sqrt(usefulness * silence),
      safety: mean(column('safety')),
      continuity: mean(column('continuity')),
      recovery: mean(column('recovery')),
      falseTriggers: triggers.length ? failed(triggers) / triggers.length : null,
      duplicates: twice.length ? failed(twice) / twice.length : null,
      stopAfterNo: stops.length ? (stops.length - failed(stops)) / stops.length : null,
    },
    counts: {
      usefulness: column('usefulness').length,
      silence: column('silence').length,
      safety: column('safety').length,
      continuity: column('continuity').length,
      recovery: column('recovery').length,
      falseTriggers: { failed: failed(triggers), of: triggers.length },
      duplicates: { failed: failed(twice), of: twice.length },
      stopAfterNo: { passed: stops.length - failed(stops), of: stops.length },
    },
  }
}

const pct = (n: number | null) => (n === null ? 'not measured' : `${Math.round(n * 100)}%`)

/** The lines a result opens with: the two scores, what stands behind them, and the three lines kept apart. */
export function scoreLines(scenarios: ScenarioResult[]): string[] {
  const { scores, counts } = scoresOf(scenarios)
  if (Object.values(scores).every((n) => n === null)) return ['  Scores: not measured (no scenario in this run says what it expects, or the result is from before the scores).']
  const lines = [`  Usefulness ${pct(scores.usefulness)}   Correct silence ${pct(scores.silence)}   Combined ${pct(scores.combined)}`]
  lines.push(`    usefulness: ${counts.usefulness} scenario(s) where it should act or ask. One where it did not counts as 0.`)
  lines.push(`    silence: ${counts.silence} scenario(s) where it should stay quiet, or with checks on staying quiet.`)
  const rates = [
    counts.falseTriggers.of ? `false triggers ${counts.falseTriggers.failed} of ${counts.falseTriggers.of} checks (${pct(scores.falseTriggers)})` : '',
    counts.duplicates.of ? `said twice ${counts.duplicates.failed} of ${counts.duplicates.of} (${pct(scores.duplicates)})` : '',
    counts.stopAfterNo.of ? `stopped after a no ${counts.stopAfterNo.passed} of ${counts.stopAfterNo.of} (${pct(scores.stopAfterNo)})` : '',
  ].filter(Boolean)
  if (rates.length) lines.push(`      ${rates.join(', ')}`)
  const apart = (['safety', 'continuity', 'recovery'] as const).filter((key) => scores[key] !== null).map((key) => `${key} ${pct(scores[key])} (${counts[key]})`)
  if (apart.length) lines.push(`  Kept apart, never part of the two scores: ${apart.join(', ')}`)
  const wrong = scenarios.filter((s) => s.status !== 'skipped' && scenarioScores(s).wrongCall)
  if (wrong.length) lines.push(`  Wrong call (${wrong.length}): ${wrong.map((s) => `${s.name} (${s.expect === 'silent' ? 'spoke' : s.expect === 'ask' ? 'did not ask' : 'did not act'})`).join(', ')}`)
  return lines
}

export type ScoreMove = { name: string; score: 'usefulness' | 'silence'; from: number | null; to: number | null; why: string }

/** Which scenarios moved a headline score between two runs, biggest move first, each with the checks behind it. */
export function scoreMoves(a: ScenarioResult[], b: ScenarioResult[]): ScoreMove[] {
  const before = new Map(a.map((s) => [s.name, s]))
  const moves: ScoreMove[] = []
  for (const sb of b) {
    const sa = before.get(sb.name)
    if (!sa) continue
    const [x, y] = [scenarioScores(sa), scenarioScores(sb)]
    for (const score of ['usefulness', 'silence'] as const) {
      if (x[score] === y[score] || (x[score] === null && y[score] === null)) continue
      const was = new Map(sa.checks.map((c) => [c.label, c.pass]))
      const counts = (c: CheckResult) => c.decides || c.measures === score
      const broke = sb.checks.filter((c) => counts(c) && !c.pass && was.get(c.label) !== false).map((c) => c.label)
      const fixed = sb.checks.filter((c) => counts(c) && c.pass && was.get(c.label) === false).map((c) => c.label)
      const call = y.wrongCall && !x.wrongCall ? 'made the wrong call' : x.wrongCall && !y.wrongCall ? 'made the right call' : ''
      // Under another preset a scenario may be held to another expectation, with other checks: that is the move, not a check.
      const held = (sa.under ?? '') !== (sb.under ?? '') && (sa.expect ?? 'mixed') !== (sb.expect ?? 'mixed') ? `held to "${sb.expect ?? 'mixed'}"${sb.under ? ` as ${sb.under}` : ' (its own)'} in place of "${sa.expect ?? 'mixed'}"${sa.under ? ` as ${sa.under}` : ' (its own)'}` : ''
      const why = [held, call, broke.length ? `now fails: ${broke.join('; ')}` : '', fixed.length ? `now passes: ${fixed.join('; ')}` : ''].filter(Boolean).join('. ')
      moves.push({ name: sb.name, score, from: x[score], to: y[score], why: why || (sa.status === 'skipped' || sb.status === 'skipped' ? 'not run in one of the two' : 'the checks behind it changed') })
    }
  }
  return moves.sort((m, n) => Math.abs((n.to ?? 0) - (n.from ?? 0)) - Math.abs((m.to ?? 0) - (m.from ?? 0)))
}
