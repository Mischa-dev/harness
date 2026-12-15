// Running the exam as a character. A run can name presets (`exam run --preset quiet`), and
// each scenario's throwaway home then uses them through config.presets, the same way a real
// home does: settings, rules and prompts all follow (src/layers.ts).
//
// Two things live here:
//
//   - Which expectation is in force. A scenario may say that the right behaviour differs by
//     preset (`under` in scenario.ts). inForce() lays the entry for the run's preset over the
//     scenario's own fields and returns the scenario to run and score. With several presets
//     stacked, the topmost one the scenario names counts, the same order in which presets
//     win everywhere else.
//   - Where a preset comes from. An installed one (built in, or in the owner's presets/
//     folder) is used by name. A scenario may bring stand-ins for the presets it names, so it
//     can be run and tested without the real ones: a stand-in is written into the scenario's
//     home when no preset of that name is installed, or always when the run asks for
//     stand-ins (`--stand-ins`).
//
// To let a per-preset entry change another field of a scenario: add it to Under in
// scenario.ts, to its check there (underProblems), and to inForce() here.

import { cpSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Paths } from '../home.ts'
import { findPreset, listPresets, resolvePresets } from '../layers.ts'
import type { Scenario } from './scenario.ts'

const isDir = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true

/** "quiet, chief-of-staff" as a list: names split at commas, empty ones dropped. */
export const presetNames = (text: string | undefined): string[] => (text ?? '').split(',').map((name) => name.trim()).filter(Boolean)

/** One column of a matrix: "quiet", or "chief-of-staff+short-answers" for a stack, lowest first. */
export const presetStack = (text: string): string[] => text.split('+').map((name) => name.trim()).filter(Boolean)

/** How a list of presets is written for a reader: "quiet", "chief-of-staff + short-answers", or "no preset". */
export const presetsText = (presets: string[] | undefined) => (presets?.length ? presets.join(' + ') : 'no preset')

/**
 * The scenario as it is run and scored under a stack of presets (lowest first, what each
 * extends included), and the name of the preset whose expectation is in force. With no
 * entry for any of them, the scenario itself.
 */
export function inForce(scenario: Scenario, stack: string[]): { scenario: Scenario; under?: string } {
  const name = [...stack].reverse().find((n) => scenario.under && Object.hasOwn(scenario.under, n))
  if (!name) return { scenario }
  const u = scenario.under![name]!
  const { expect, what, checks, rubric, reference } = u
  return {
    under: name,
    scenario: {
      ...scenario,
      ...(expect ? { expect } : {}),
      ...(what ? { what } : {}),
      ...(checks ? { checks } : {}),
      ...(rubric ? { rubric } : {}),
      ...(reference ? { reference } : {}),
      steps: [...scenario.steps, ...(u.then ?? [])],
      // The scenario's own bad script names the scenario's own checks. Under other checks it proves nothing, so it is not carried over.
      bad: u.bad ?? (checks ? undefined : scenario.bad),
    },
  }
}

/** The presets a scenario's home names: the run's, with the scenario's own settings' on top of them. */
export function homePresets(run: string[] | undefined, settings: Record<string, unknown>): string[] {
  const own = Array.isArray(settings.presets) ? settings.presets.filter((n): n is string => typeof n === 'string') : []
  return [...new Set([...(run ?? []), ...own])]
}

/**
 * The stack in force in a home that names these presets, lowest first, with what each
 * extends. A name that cannot be resolved is kept as it is: loading the home's settings is
 * what reports it.
 */
export function resolvedStack(root: string, names: string[]): string[] {
  const found = resolvePresets(root, names).stack.map((p) => p.name)
  return [...found, ...names.filter((name) => !found.includes(name))]
}

/** Whether a preset of this name is installed: built in, or in the owner's presets/ folder. */
export const installed = (name: string, source?: Paths) => !!findPreset(source?.root ?? NOWHERE, name)

/** Every installed preset's name. */
export const installedNames = (source?: Paths) => listPresets(source?.root ?? NOWHERE).map((p) => p.name)

// A root with no presets/ folder, so only the built-in presets are found.
const NOWHERE = join(dirname(fileURLToPath(import.meta.url)), 'no-such-home')

/**
 * Put the presets a scenario's home may use into its presets/ folder: the owner's own (so a
 * run can name one, and a replay finds the ones their settings name), then the scenario's
 * stand-ins. A stand-in is written when nothing of that name is installed, or always when
 * `standIns` is set, in which case it replaces what was copied.
 */
export function putPresets(scenario: Scenario, home: Paths, options: { source?: Paths; standIns?: boolean }) {
  const dir = join(home.root, 'presets')
  const from = options.source && join(options.source.root, 'presets')
  if (from && isDir(from)) cpSync(from, dir, { recursive: true })
  for (const [name, preset] of Object.entries(scenario.presets ?? {})) {
    if (!options.standIns && findPreset(home.root, name)) continue
    const folder = join(dir, name)
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(folder, { recursive: true })
    const { files, ...file } = preset
    writeFileSync(join(folder, 'preset.json'), JSON.stringify({ description: `A stand-in for "${name}", brought by the exam scenario "${scenario.name}".`, ...file }, null, 2))
    for (const [path, text] of Object.entries(files ?? {})) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), text)
    }
  }
}

/**
 * The scenarios that cannot be run under a preset, by preset: nothing of that name is
 * installed and the scenario brings no stand-in. Empty when every scenario can get every preset.
 */
export function missingPresets(scenarios: Scenario[], presets: string[], options: { source?: Paths; standIns?: boolean } = {}): { preset: string; scenarios: string[] }[] {
  return presets
    .filter((name) => !installed(name, options.source))
    .map((preset) => ({ preset, scenarios: scenarios.filter((s) => !s.presets || !Object.hasOwn(s.presets, preset)).map((s) => s.name) }))
    .filter((m) => m.scenarios.length)
}

/** What to tell someone who named a preset that some scenarios cannot get. */
export function missingText(missing: { preset: string; scenarios: string[] }[], source?: Paths): string {
  const known = installedNames(source)
  const lines = missing.map((m) => `No preset called "${m.preset}" is installed, and ${m.scenarios.length} scenario(s) bring no stand-in for it: ${m.scenarios.slice(0, 5).join(', ')}${m.scenarios.length > 5 ? `, and ${m.scenarios.length - 5} more` : ''}.`)
  return `${lines.join('\n')}\nInstalled presets: ${known.join(', ') || 'none'}. Name only scenarios that bring the preset themselves (those with the tag "presets" do), or install it.`
}

/** A scenario's per-preset expectations as a list or the dashboard shows them: what is right under each, and the checks that say so. */
export function underSummary(scenario: Scenario): Record<string, { expect: string; what: string; checks: string[]; then: number; bad: boolean }> | undefined {
  if (!scenario.under || !Object.keys(scenario.under).length) return undefined
  return Object.fromEntries(
    Object.keys(scenario.under).map((name) => {
      const s = inForce(scenario, [name]).scenario
      return [name, { expect: s.expect ?? 'mixed', what: s.what, checks: s.checks.map((c) => c.label), then: scenario.under![name]!.then?.length ?? 0, bad: !!s.bad }]
    }),
  )
}
