// The exam: a set of situations the assistant is put in, with checks on what it did, so a
// change to a prompt, a model or a part can be judged by more than a feeling. It scores two
// things apart: acting well when it should act, and staying quiet when it should not.
//
//   exam list                         the scenarios, what each expects, and their tags
//   exam run [names] [--tag t]        run them with the scenarios' own scripts (free)
//   exam run --profile <name>         run them with a real model (costs money; --real means --profile main)
//   exam run --baseline               the same, with the initiative machinery off, to compare against
//   exam run --bad                    play each scenario's wrong script and see that its checks catch it
//   exam run --preset quiet           run them in homes that use a preset (a comma list is a stack)
//   exam matrix --presets a,b,c       the same scenarios once per preset, in one table
//   exam baseline                     what the baseline switches off
//   exam replay <file.jsonl>          feed a file of time-stamped events and count what would have reached you
//   exam replay <file> --presets a,b  the same, once per preset, side by side
//   exam show [result] [scenario]     read a saved result, down to what happened in one scenario
//   exam compare <a> <b>              the two scores side by side, and what moved them
//
// This file is only the door: the command, the dashboard's routes, the settings. The machinery
// is in src/exam/ and is loaded when the exam is used, so it costs nothing otherwise.
// Scenarios are in exam/scenarios/, one file each. docs/exam.md explains all of it.
//
// A real model is only ever called when the command line names a profile (or says --real).
// No route and no chat command starts a run, and a test process is refused (src/exam/real.ts).

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { Type } from 'typebox'
import { loadConfig, type Config } from '../config.ts'
import type { Paths } from '../home.ts'
import type { Scenario } from '../exam/scenario.ts'
import { refuse, registerCli, registerCommand, registerRoute, registerSettings, settingsOf, type CliContext } from '../registry.ts'
import { registerWords, say } from '../words.ts'

type ExamSettings = { maxCost: number; jobs: number; turns: number; toolCalls: number; seconds: number }

registerSettings('exam', {
  description: 'The exam: caps for runs with a real model.',
  schema: Type.Object(
    {
      maxCost: Type.Number({ minimum: 0, description: 'A run with a real model stops once it has spent this much, in the provider\'s currency. 0: no cap. --max-cost overrides it.' }),
      jobs: Type.Integer({ minimum: 1, maximum: 8, description: 'How many scenarios run at once. --jobs overrides it.' }),
      turns: Type.Integer({ minimum: 1, maximum: 200, description: 'A scenario is stopped after this many model turns.' }),
      toolCalls: Type.Integer({ minimum: 1, maximum: 2000, description: 'A scenario is stopped after this many tool calls.' }),
      seconds: Type.Integer({ minimum: 5, maximum: 3600, description: 'A scenario with a real model is stopped after this many seconds.' }),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: { maxCost: 5, jobs: 2, turns: 12, toolCalls: 80, seconds: 240 },
})

const out = (text = '') => console.log(text)
const hasHome = (paths: Paths) => existsSync(paths.config)
const pct = (n: number | null | undefined) => (n === null || n === undefined ? 'not measured' : `${Math.round(n * 100)}%`)
/** "usefulness 92%, silence 81%, combined 86%", or nothing for a result from before the scores. */
const twoScores = (scores?: { usefulness: number | null; silence: number | null; combined: number | null }) =>
  scores && (scores.usefulness !== null || scores.silence !== null) ? `usefulness ${pct(scores.usefulness)}, silence ${pct(scores.silence)}, combined ${pct(scores.combined)}` : ''

/** Take every "--name value" out of the arguments; a value may also be a comma-separated list. */
function every(ctx: CliContext, name: string): string[] {
  const found: string[] = []
  for (let value = ctx.flag(name); value !== undefined; value = ctx.flag(name)) found.push(...value.split(',').map((v) => v.trim()).filter(Boolean))
  return found
}

function numberFlag(ctx: CliContext, name: string): number | undefined {
  const text = ctx.flag(name)
  if (text === undefined) return undefined
  if (text.trim() === '' || !Number.isFinite(+text) || +text < 0) throw Error(`--${name} needs a number, not "${text}".`)
  return +text
}

function readOverlay(file: string | undefined): Record<string, unknown> | undefined {
  if (!file) return undefined
  const value = JSON.parse(readFileSync(resolve(file), 'utf8')) as unknown
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`--config: ${file} must hold a JSON object of settings.`)
  return value as Record<string, unknown>
}

/**
 * The profile a command line asks for, or undefined for a free run. A real model takes
 * naming one: with no flag at all the run is always the free one, whatever the home has set up.
 */
function askedProfile(ctx: CliContext, free: string): string | undefined {
  const reference = ctx.has(free)
  const real = ctx.has('real')
  const profile = ctx.flag('profile')
  if (reference && (profile || real)) throw Error(`Give --${free} or --profile, not both.`)
  return profile ?? (real ? 'main' : undefined)
}

/** The parts the baseline names to leave out that this process has loaded all the same. Parts are loaded once, when the program starts. */
async function loadedAnyway(names: string[]): Promise<string[]> {
  const all = readdirSync(new URL('./', import.meta.url)).filter((f) => f.endsWith('.ts')).map((f) => f.slice(0, -3))
  // Naming every part as left out loads nothing new and answers with what is loaded already.
  const loaded = await (await import('../builtin.ts')).loadParts(all)
  return names.filter((name) => loaded.includes(name))
}

async function list(ctx: CliContext) {
  const { loadScenarios, pickScenarios } = await import('../exam/scenario.ts')
  const tags = every(ctx, 'tag')
  const all = await loadScenarios(hasHome(ctx.paths) ? ctx.paths : undefined)
  const scenarios = tags.length ? pickScenarios(all, [], tags) : all
  const width = Math.max(...scenarios.map((s) => s.name.length))
  const { underSummary } = await import('../exam/under.ts')
  const words = (expect: string) => ({ act: 'act', ask: 'ask first', silent: 'stay quiet', mixed: 'a mix' })[expect] ?? expect
  for (const s of scenarios) {
    out(`${s.name.padEnd(width)}  ${s.title}  [${s.tags.join(', ')}]\n${' '.repeat(width)}  ${s.expect && s.expect !== 'mixed' ? `Right here: ${words(s.expect)}. ` : ''}${s.what}${s.known ? `\n${' '.repeat(width)}  Known failure: ${s.known}` : ''}`)
    // A scenario whose right answer depends on the character says so, one line per preset.
    for (const [preset, u] of Object.entries(underSummary(s) ?? {})) out(`${' '.repeat(width)}  As ${preset}: ${words(u.expect)}. ${u.what}`)
  }
  const counts = new Map<string, number>()
  for (const s of scenarios) for (const tag of s.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  const expects = (['act', 'ask', 'silent', 'mixed'] as const).map((e) => `${e} ${scenarios.filter((s) => (s.expect ?? 'mixed') === e).length}`)
  out(`\n${scenarios.length} scenarios. Tags: ${[...counts].sort().map(([tag, n]) => `${tag} (${n})`).join(', ')}`)
  out(`What is right in them: ${expects.join(', ')}. Usefulness is scored on act and ask, correct silence on silent.`)
}

async function run(ctx: CliContext) {
  const { paths } = ctx
  const profile = askedProfile(ctx, 'reference')
  const baseline = ctx.has('baseline')
  const bad = ctx.has('bad')
  const judge = ctx.flag('judge')
  const jobsFlag = numberFlag(ctx, 'jobs')
  const maxCostFlag = numberFlag(ctx, 'max-cost')
  const label = ctx.flag('label')
  const outFile = ctx.flag('out')
  const overlay = readOverlay(ctx.flag('config'))
  const keepHome = ctx.has('keep')
  const tags = every(ctx, 'tag')
  const presets = every(ctx, 'preset')
  const standIns = ctx.has('stand-ins')
  const names = ctx.args.slice(1)
  const stray = names.find((n) => n.startsWith('--'))
  if (stray) throw Error(`"exam run" has no option ${stray}.${stray === '--presets' ? ' To run once per preset, use "exam matrix --presets a,b". To stack presets in one run, use --preset a,b.' : ''}`)
  if (bad && (profile || judge || baseline)) throw Error('--bad plays the scenarios\' own wrong scripts. It takes no --profile, --judge or --baseline.')

  const home = hasHome(paths)
  let config: Config | undefined
  if (home) config = loadConfig(paths)
  if ((profile || judge) && !config) ctx.needHome()
  for (const [name, flagName] of [[profile, 'profile'], [judge, 'judge']] as const)
    if (name && !config?.profiles[name]) throw Error(`--${flagName}: there is no profile called "${name}". Known: ${Object.keys(config?.profiles ?? {}).join(', ')}.`)

  const settings = settingsOf<ExamSettings>(config ?? ({ settings: {} } as Config), 'exam')
  const jobs = Math.max(1, Math.min(8, Math.floor(jobsFlag ?? settings.jobs)))
  const maxCost = maxCostFlag ?? settings.maxCost

  const { loadScenarios, pickScenarios } = await import('../exam/scenario.ts')
  const { runScenarios } = await import('../exam/run.ts')
  const { isRed, resultsDir, saveResult, summarise, summaryText } = await import('../exam/results.ts')
  const { assertRealModelAllowed, realRunNotice } = await import('../exam/real.ts')
  const { inForce, missingPresets, missingText, presetsText } = await import('../exam/under.ts')
  const scenarios = pickScenarios(await loadScenarios(home ? paths : undefined), names, tags)
  const width = Math.max(...scenarios.map((s) => s.name.length))
  const source = home ? paths : undefined
  const missing = missingPresets(scenarios, presets, { source, standIns })
  if (missing.length) throw Error(missingText(missing, source))

  if (bad) {
    const proofs = await proveAll(scenarios, { jobs, presets, standIns, width })
    process.exitCode = proofs.missed ? 1 : 0
    return
  }

  if (profile || judge) assertRealModelAllowed(profile ? `"exam run --profile ${profile}"` : `"exam run --judge ${judge}"`)
  if (profile) {
    const p = config!.profiles[profile]!
    out(`${realRunNotice({ what: `run ${scenarios.length} scenario(s)${presets.length ? ` as ${presetsText(presets)}` : ''}`, profile, engine: p.use, model: p.model, jobs, maxCost, turns: settings.turns, toolCalls: settings.toolCalls, seconds: settings.seconds, judge, baseline, home: paths.root })}\n`)
  } else {
    out(`Reference run of ${scenarios.length} scenario(s): each scenario's own script plays the model. It is free, and it proves the scenarios and checks work, not that a model does.`)
    if (presets.length) out(`Every scenario's home uses ${presetsText(presets)}. With the reference scripts this shows the plumbing works, not that the character behaves differently.${scenarios.some((s) => inForce(s, presets).under) ? ' Scenarios that say what is right for this preset are held to that.' : ''}`)
    if (config?.profiles.main?.model) out('No model is called without being named. To put yours through the exam, which costs money: exam run --profile main')
    if (baseline) out('This is a baseline run. With the reference scripts it only checks the plumbing: a script makes the same moves whatever the settings say.')
    if (judge) out(`The judge is the profile "${judge}": those calls are real and cost money. ${maxCost > 0 ? `Cost cap: the run stops once it has spent ${maxCost}.` : 'There is no cost cap (--max-cost 0).'}`)
    out()
  }
  if (baseline) {
    const { baselineOverlay } = await import('../exam/baseline.ts')
    const stayed = await loadedAnyway(((baselineOverlay().parts as { without?: string[] } | undefined)?.without ?? []))
    if (stayed.length) out(`The baseline leaves out the part(s) ${stayed.join(', ')}, but this program had loaded ${stayed.length === 1 ? 'it' : 'them'} already. ${stayed.length === 1 ? 'It is' : 'They are'} switched off by settings instead, where the part has a switch.\n`)
  }

  const done = await runScenarios(scenarios, {
    profile,
    judge,
    source: home ? paths : undefined,
    overlay,
    baseline,
    presets,
    standIns,
    jobs,
    maxCost: profile || judge ? maxCost : 0,
    keepHome,
    caps: profile ? { turns: settings.turns, toolCalls: settings.toolCalls, seconds: settings.seconds } : undefined,
    onDone: (r) => out(`${r.status === 'passed' ? 'pass ' : r.status === 'failed' ? (r.known ? 'known' : 'FAIL ') : 'skip '} ${r.name.padEnd(width)}  ${r.status === 'skipped' ? 'not run' : `${r.checks.filter((c) => c.pass).length}/${r.checks.length} checks, ${r.turns} turn(s)${r.cost ? `, cost ${r.cost.toFixed(4)}` : ''}, ${r.seconds.toFixed(1)}s`}`),
  })
  const result = summarise(done.results, { label, profile, judge, overlay, baseline, presets, standIns, budget: done.budget, seconds: done.seconds, source: home ? paths : undefined })
  out(`\n${summaryText(result)}`)
  const saved: string[] = []
  if (home) saved.push(saveResult(result, join(resultsDir(paths), `${result.id}.json`)))
  if (outFile) saved.push(saveResult(result, resolve(outFile)))
  out(saved.length ? `\nSaved: ${saved.join(' and ')}\nRead a failure with: exam show ${home ? result.id : outFile} <scenario>` : '\nNot saved: there is no home folder yet. Give --out <file> to keep the result.')
  // A baseline run is there to be compared, and is expected to fail what the machinery is for.
  process.exitCode = !baseline && isRed(result) ? 1 : 0
}

/** Play the wrong scripts of the scenarios that have one under these presets, and say which were caught. */
async function proveAll(scenarios: Scenario[], options: { jobs: number; presets: string[]; standIns: boolean; width: number; quiet?: boolean }): Promise<{ proofs: number; missed: number }> {
  const { proveScenarios } = await import('../exam/run.ts')
  const { inForce, presetsText } = await import('../exam/under.ts')
  const withBad = scenarios.filter((s) => inForce(s, options.presets).scenario.bad)
  if (!withBad.length) throw Error(`None of these scenarios has a bad script${options.presets.length ? ` as ${presetsText(options.presets)}` : ''}.`)
  if (!options.quiet) out(`Playing the wrong script of ${withBad.length} scenario(s)${options.presets.length ? ` as ${presetsText(options.presets)}` : ''}. Each must fail exactly the checks it names: that is the proof the checks catch a wrong run. It is free.\n`)
  const proofs = await proveScenarios(withBad, {
    jobs: options.jobs,
    presets: options.presets,
    standIns: options.standIns,
    onDone: (p) => out(`${p.ok ? 'caught' : 'MISSED'}  ${p.name.padEnd(options.width)}  ${p.under ? `(as ${p.under})  ` : ''}${p.ok ? `fails ${p.failed.length} check(s), as meant` : `meant to fail: ${p.meant.join('; ') || 'none'}. Failed: ${p.failed.join('; ') || 'none'}`}`),
  })
  const missed = proofs.filter((p) => !p.ok).length
  out(`\n${proofs.length - missed} of ${proofs.length} wrong scripts were caught by exactly the checks they name.${scenarios.length > withBad.length ? ` ${scenarios.length - withBad.length} scenario(s) have no bad script${options.presets.length ? ' here' : ''}.` : ''}`)
  return { proofs: proofs.length, missed }
}

async function matrix(ctx: CliContext) {
  const { paths } = ctx
  const profile = askedProfile(ctx, 'reference')
  const presetsFlag = ctx.flag('presets')
  const standIns = ctx.has('stand-ins')
  const bad = ctx.has('bad')
  const jobsFlag = numberFlag(ctx, 'jobs')
  const maxCostFlag = numberFlag(ctx, 'max-cost')
  const label = ctx.flag('label')
  const overlay = readOverlay(ctx.flag('config'))
  const tags = every(ctx, 'tag')
  const names = ctx.args.slice(1)
  const stray = names.find((n) => n.startsWith('--'))
  if (stray) throw Error(`"exam matrix" has no option ${stray}.`)
  if (!presetsFlag) throw Error('Usage: exam matrix --presets quiet,chief-of-staff,autopilot [scenarios] [--tag T] [--stand-ins] [--bad] [--profile P]   (a column may be a stack, "chief-of-staff+short-answers", or "none")')
  if (bad && profile) throw Error('--bad plays the scenarios\' own wrong scripts. It takes no --profile.')

  const { matrixColumns, matrixText, runMatrix, columnName } = await import('../exam/matrix.ts')
  const columns = matrixColumns(presetsFlag)
  const home = hasHome(paths)
  const config = home ? loadConfig(paths) : undefined
  if (profile && !config) ctx.needHome()
  if (profile && !config?.profiles[profile]) throw Error(`--profile: there is no profile called "${profile}". Known: ${Object.keys(config?.profiles ?? {}).join(', ')}.`)
  const settings = settingsOf<ExamSettings>(config ?? ({ settings: {} } as Config), 'exam')
  const jobs = Math.max(1, Math.min(8, Math.floor(jobsFlag ?? settings.jobs)))
  const maxCost = maxCostFlag ?? settings.maxCost
  const { loadScenarios, pickScenarios } = await import('../exam/scenario.ts')
  const { missingPresets, missingText } = await import('../exam/under.ts')
  const { resultsDir, saveResult } = await import('../exam/results.ts')
  const { assertRealModelAllowed, realRunNotice } = await import('../exam/real.ts')
  const source = home ? paths : undefined
  const scenarios = pickScenarios(await loadScenarios(source), names, tags)
  const width = Math.max(...scenarios.map((s) => s.name.length))
  const missing = missingPresets(scenarios, [...new Set(columns.flat())], { source, standIns })
  if (missing.length) throw Error(missingText(missing, source))

  if (bad) {
    let missed = 0
    for (const presets of columns) {
      out(`--- ${columnName(presets)} ---`)
      missed += (await proveAll(scenarios, { jobs, presets, standIns, width, quiet: true }).catch((e: Error) => (out(e.message), { proofs: 0, missed: 0 }))).missed
      out()
    }
    process.exitCode = missed ? 1 : 0
    return
  }

  if (profile) {
    assertRealModelAllowed(`"exam matrix --profile ${profile}"`)
    const p = config!.profiles[profile]!
    out(`${realRunNotice({ what: `run ${scenarios.length} scenario(s) once for each of ${columns.length} preset column(s), ${scenarios.length * columns.length} runs in all`, profile, engine: p.use, model: p.model, jobs, maxCost, turns: settings.turns, toolCalls: settings.toolCalls, seconds: settings.seconds, home: paths.root })}\n`)
  } else out(`Reference matrix: ${scenarios.length} scenario(s) once for each of ${columns.length} preset column(s). It is free. With the reference scripts it shows the plumbing works, not that the characters behave differently.\n`)

  const done = await runMatrix(scenarios, columns, {
    profile,
    source,
    overlay,
    standIns,
    jobs,
    label,
    maxCost: profile ? maxCost : 0,
    caps: profile ? { turns: settings.turns, toolCalls: settings.toolCalls, seconds: settings.seconds } : undefined,
    onColumn: (presets) => out(`Running as ${columnName(presets)}...`),
  })
  out(`\n${matrixText(done)}`)
  if (home) {
    for (const column of done) saveResult(column.result, join(resultsDir(paths), `${column.result.id}.json`))
    out(`\nSaved ${done.length} result(s), one per column, in ${resultsDir(paths)}. Read one with: exam show ${done[0]!.result.id}`)
  } else out('\nNot saved: there is no home folder yet.')
  // A column under a preset is held to what the scenarios say is right for it, so a failure is a real one.
  process.exitCode = done.some((c) => c.result.scenarios.some((s) => s.status === 'failed' && !s.known)) ? 1 : 0
}

async function replayFile(ctx: CliContext) {
  const { paths } = ctx
  const profile = askedProfile(ctx, 'reference-none')
  const untilText = ctx.flag('until')
  const maxCostFlag = numberFlag(ctx, 'max-cost')
  const turns = numberFlag(ctx, 'max-turns')
  const outFile = ctx.flag('out')
  const label = ctx.flag('label')
  const memory = ctx.has('memory')
  const keepHome = ctx.has('keep')
  const transcript = ctx.has('transcript')
  const presetFlag = ctx.flag('preset')
  const presetsFlag = ctx.flag('presets')
  const [, file] = ctx.args
  if (!file) throw Error('Usage: exam replay <file.jsonl> [--profile P | --reference-none] [--preset P | --presets A,B] [--until "YYYY-MM-DD HH:MM"] [--memory] [--max-cost N] [--max-turns N] [--out FILE] [--transcript]')
  if (presetFlag !== undefined && presetsFlag !== undefined) throw Error('Give --preset (one character, a comma list is a stack) or --presets (once per preset, side by side), not both.')
  if (!existsSync(file)) throw Error(`There is no file ${file}.`)

  const home = hasHome(paths)
  const config = home ? loadConfig(paths) : undefined
  if (profile && !config) ctx.needHome()
  if (profile && !config?.profiles[profile]) throw Error(`--profile: there is no profile called "${profile}". Known: ${Object.keys(config?.profiles ?? {}).join(', ')}.`)
  const { readReplay, replay, replayColumnsText, replayOverlay, replayText, replayTime, saveReplay } = await import('../exam/replay.ts')
  const { matrixColumns, columnName } = await import('../exam/matrix.ts')
  const { installed, installedNames, presetNames } = await import('../exam/under.ts')
  // One replay as the owner's settings are, one as a stack of presets, or one per column.
  const columns: (string[] | undefined)[] = presetsFlag !== undefined ? matrixColumns(presetsFlag) : presetFlag !== undefined ? [presetNames(presetFlag)] : [undefined]
  // A replay brings no stand-ins: a preset has to be installed, built in or in your presets/ folder.
  const unknown = [...new Set(columns.flatMap((c) => c ?? []))].filter((name) => !installed(name, home ? paths : undefined))
  if (unknown.length) throw Error(`No preset called ${unknown.map((n) => `"${n}"`).join(', ')} is installed. Installed presets: ${installedNames(home ? paths : undefined).join(', ') || 'none'}.`)
  const { EXAM_TIMEZONE } = await import('../exam/scenario.ts')
  const { assertRealModelAllowed, realRunNotice } = await import('../exam/real.ts')
  const overlay = replayOverlay(readOverlay(ctx.flag('config')))
  const tz = config?.timezone ?? EXAM_TIMEZONE
  const read = readReplay(readFileSync(file, 'utf8'), tz)
  if (read.problems.length) throw Error(`${file} cannot be replayed:\n${read.problems.map((p) => `  ${p}`).join('\n')}`)
  const until = untilText === undefined ? undefined : replayTime(untilText, tz)
  if (untilText !== undefined && until === undefined) throw Error(`--until needs a time such as "2026-12-15 18:00", not "${untilText}".`)
  const settings = settingsOf<ExamSettings>(config ?? ({ settings: {} } as Config), 'exam')
  const maxCost = maxCostFlag ?? settings.maxCost

  if (profile) {
    assertRealModelAllowed(`"exam replay --profile ${profile}"`)
    const p = config!.profiles[profile]!
    out(`${realRunNotice({ what: `replay ${read.events.length} event(s)${columns.length > 1 ? `, once for each of ${columns.length} presets` : ''}`, profile, engine: p.use, model: p.model, jobs: 1, maxCost, turns: turns ?? 300, toolCalls: 3000, seconds: 3600, home: paths.root })}`)
    out('Nothing is sent: channels, sources and tool servers are cut, and what would have gone out is only counted.\n')
  } else out(`Replaying ${read.events.length} event(s) from ${file} with no model: every turn ends at once and does nothing. This proves the file and the plumbing. It is free.\n`)

  if (columns.length > 1) {
    const results = []
    for (const presets of columns) {
      out(`Replaying as ${columnName(presets ?? [])}...`)
      results.push(await replay(read.events, { profile, source: home ? paths : undefined, overlay, until, maxCost, turns, memory, keepHome, presets }))
    }
    out(`\n${replayColumnsText(results, file)}`)
    const stamp = results[0]!.at.slice(0, 19).replace(/:/g, '-')
    const base = (label || basename(file).replace(/\.jsonl?$/, '')).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60) || 'replay'
    const saved = home ? results.map((r, i) => saveReplay(r, join(paths.root, 'exam', 'replays', `${stamp}-${base}-${columnName(columns[i] ?? [])}.json`))) : []
    out(saved.length ? `\nSaved, one file per preset: ${saved.join(', ')}` : '\nNot saved: there is no home folder yet.')
    return
  }
  const result = await replay(read.events, { profile, source: home ? paths : undefined, overlay, until, maxCost, turns, memory, keepHome, presets: columns[0] })
  out(replayText(result, file))
  if (transcript) {
    const { transcriptText } = await import('../exam/seen.ts')
    out(`\nWhat happened:\n${transcriptText(result.transcript)}`)
  }
  const id = `${result.at.slice(0, 19).replace(/:/g, '-')}-${(label || basename(file).replace(/\.jsonl?$/, '')).replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60) || 'replay'}`
  const saved: string[] = []
  if (home) saved.push(saveReplay(result, join(paths.root, 'exam', 'replays', `${id}.json`)))
  if (outFile) saved.push(saveReplay(result, resolve(outFile)))
  out(saved.length ? `\nSaved, with everything that happened: ${saved.join(' and ')}` : '\nNot saved: there is no home folder yet. Give --out <file> to keep it. Add --transcript to read everything that happened.')
}

async function show(ctx: CliContext) {
  const { findResult, listResults, scenarioText, summaryText } = await import('../exam/results.ts')
  const full = ctx.has('full')
  const [, name, scenario] = ctx.args
  if (!name) {
    const results = hasHome(ctx.paths) ? listResults(ctx.paths, 30) : []
    if (!results.length) return out('No results are saved yet. Run: exam run')
    for (const r of results) out(`${r.id}  ${twoScores(r.scores) ? `${twoScores(r.scores)}; ` : ''}${r.passed}/${r.total} passed, score ${Math.round(r.score * 100)}%, ${r.reference ? 'reference' : r.model}${r.presets.length ? `, as ${r.presets.join(' + ')}` : ''}${r.cost ? `, cost ${r.cost.toFixed(2)}` : ''}`)
    return out('\nShow one with: exam show <id> [scenario]   ("last" is the newest)')
  }
  const result = findResult(ctx.paths, name)
  if (!scenario) return out(summaryText(result))
  const found = result.scenarios.find((s) => s.name === scenario)
  if (!found) throw Error(`That result has no scenario called "${scenario}". It has: ${result.scenarios.map((s) => s.name).join(', ')}.`)
  out(scenarioText(found, { transcript: true, full }))
}

async function compareRuns(ctx: CliContext) {
  const { compare, findResult } = await import('../exam/results.ts')
  const [, a, b] = ctx.args
  if (!a || !b) throw Error('Usage: exam compare <a> <b>   (ids, files, "last" or "last-1")')
  out(compare(findResult(ctx.paths, a), findResult(ctx.paths, b)).text)
}

registerCli({
  name: 'exam',
  usage: 'exam list | run [names] [--tag T] [--profile P | --real] [--preset P[,P]] [--baseline] [--bad] [--judge P] [--jobs N] [--label L] [--max-cost N] | matrix --presets A,B,C [names] | baseline | replay <file.jsonl> [--preset P | --presets A,B] | show [result] [scenario] | compare <a> <b>',
  summary: 'Put the assistant through its scenarios and see whether a change helped or hurt',
  group: 'Quality',
  details:
    'A scenario puts the assistant in a situation and checks what it did. A result leads with two scores kept apart: usefulness (when it should act, did it, and rightly) and correct silence (when it should stay quiet, did it), and their combined score. ' +
    '"exam run" plays each scenario\'s own script in place of a model: it is free and proves the scenarios work. A real model is only called when you name it: --profile <name>, or --real for the main profile. That costs money; it says what it is about to do and the cost cap first, and every scenario runs in a throwaway home, never yours. ' +
    '--baseline runs the same scenarios with the initiative machinery off ("exam baseline" prints what), so "exam compare" of a normal run and a baseline run shows what that machinery adds or costs. --bad plays each scenario\'s wrong script, to prove its checks catch it. ' +
    '--judge asks a second model the rubric questions (tone, whether a message was worth the interruption); its scores are shown apart and never decide a pass. ' +
    '--config <file> lays settings over every scenario, --out <file> also writes the result there, --keep leaves the throwaway homes on disk. ' +
    '--preset <name> runs every scenario in a home that uses that preset (a comma list is a stack, lowest first), and a scenario that says what is right for that preset is held to it. "exam matrix --presets quiet,chief-of-staff,autopilot" runs the same scenarios once per preset and sets the scores side by side; each column is saved as its own result. --stand-ins uses the presets the scenarios bring themselves in place of installed ones. With the reference scripts this proves the plumbing, not that the characters behave differently. ' +
    '"exam replay <file.jsonl>" feeds a file of time-stamped events (say, hook, source, time, answer) on a test clock and counts what would have reached you, by day. It sends nothing. Without --profile no model is used and it only proves the plumbing. --preset <name> replays as that character in place of your presets; --presets a,b replays once per preset and sets the counts side by side. ' +
    'Results are saved in the home under exam/results/. "exam show" prints one ("last" is the newest; add a scenario name to read what happened, --full for everything), and "exam compare" sets two side by side.',
  examples: ['exam list', 'exam run', 'exam run --tag silence', 'exam run --profile main --label before', 'exam run --profile main --baseline --label plain', 'exam run --profile main --judge cheap --max-cost 2', 'exam run --bad', 'exam run --preset quiet', 'exam matrix --presets quiet,chief-of-staff,autopilot --tag presets', 'exam baseline', 'exam replay exam/replays/example.jsonl', 'exam replay exam/replays/example.jsonl --presets quiet,chief-of-staff', 'exam show last morning-brief', 'exam compare before after'],
  async run(ctx) {
    const verb = ctx.args[0] ?? 'list'
    try {
      if (verb === 'list') await list(ctx)
      else if (verb === 'run') await run(ctx)
      else if (verb === 'matrix') await matrix(ctx)
      else if (verb === 'baseline') out((await import('../exam/baseline.ts')).baselineText())
      else if (verb === 'replay') await replayFile(ctx)
      else if (verb === 'show') await show(ctx)
      else if (verb === 'compare') await compareRuns(ctx)
      else throw Error(`"exam" does not know "${verb}". Use: exam list, exam run, exam matrix, exam baseline, exam replay, exam show, exam compare.`)
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e))
      process.exitCode = 1
    }
  },
})

// --- the dashboard ----------------------------------------------------------------------------------

registerRoute('GET', '/api/exam/scenarios', async ({ assistant }) => {
  const { loadScenarios } = await import('../exam/scenario.ts')
  const { underSummary } = await import('../exam/under.ts')
  // `under`, where a scenario has it: by preset, what is right there, what good looks like, and the labels of the checks that say so.
  return {
    scenarios: (await loadScenarios(assistant.paths)).map((s) => {
      const under = underSummary(s)
      return { name: s.name, title: s.title, what: s.what, tags: s.tags, expect: s.expect ?? 'mixed', ...(s.known ? { known: s.known } : {}), ...(under ? { under } : {}) }
    }),
  }
})

// Each row carries `scores`: usefulness, silence and combined, with safety, continuity and recovery apart,
// and `presets`: the presets the run's homes used, lowest first (empty for none).
registerRoute('GET', '/api/exam/results', async ({ assistant }) => {
  const { listResults } = await import('../exam/results.ts')
  return { results: listResults(assistant.paths) }
})

registerRoute('GET', '/api/exam/results/:id', async ({ assistant, params }) => {
  const { loadResult } = await import('../exam/results.ts')
  const result = loadResult(assistant.paths, params.id!)
  if (!result) throw refuse(404, 'No such result.')
  return result
})

// --- chat ---------------------------------------------------------------------------------------

// The answer is the owner's to reword (words.json); the values are worked out here.
registerWords('exam', {
  'chat-none': 'No exam has been run yet. From the terminal: node main.ts exam run',
  'chat-last': {
    text: 'Last exam, {{id}}: {{scores}}{{passed}} of {{total}} scenarios passed ({{how}}).{{failing}}\nRead it with: node main.ts exam show {{id}}',
    note: '{{scores}} is "usefulness 92%, silence 81%, combined 86%. " or empty; {{how}} says which model or presets; {{failing}} is " Not all passing: tag 2/3." or empty.',
  },
})

registerCommand({
  name: 'exam',
  description: 'How the last exam run went. Runs are started from the terminal.',
  run: async (assistant) => {
    const { listResults } = await import('../exam/results.ts')
    const [last] = listResults(assistant.paths, 1)
    if (!last) return say(assistant.paths, 'exam.chat-none')
    const tags = Object.entries(last.byTag).filter(([, t]) => t.passed < t.total).map(([tag, t]) => `${tag} ${t.passed}/${t.total}`)
    const scores = twoScores(last.scores)
    const how = `${last.reference ? 'reference scripts, no model' : last.model}${last.presets.length ? `, as ${last.presets.join(' + ')}` : ''}${last.cost ? `, cost ${last.cost.toFixed(2)}` : ''}`
    return say(assistant.paths, 'exam.chat-last', { id: last.id, scores: scores ? `${scores}. ` : '', passed: last.passed, total: last.total, how, failing: tags.length ? ` Not all passing: ${tags.join(', ')}.` : '' })
  },
})
