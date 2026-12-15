// The exam: a set of situations the assistant is put in, with checks on what it did, so a
// change to a prompt, a model or a part can be judged by more than a feeling.
//
//   exam list                         the scenarios and their tags
//   exam run [names] [--tag t]        run them: with the scenarios' own scripts (free), or a real model
//   exam show [result] [scenario]     read a saved result, down to what happened in one scenario
//   exam compare <a> <b>              what got better, what got worse, what is unchanged
//
// This file is only the door: the command, the dashboard's routes, the settings. The machinery
// is in src/exam/ and is loaded when the exam is used, so it costs nothing otherwise.
// Scenarios are in exam/scenarios/, one file each. docs/exam.md explains all of it.
//
// No route and no chat command starts a run with a real model: that costs money, so it is
// only ever started from the terminal.

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Type } from 'typebox'
import { loadConfig, type Config } from '../config.ts'
import type { Paths } from '../home.ts'
import { refuse, registerCli, registerCommand, registerRoute, registerSettings, settingsOf, type CliContext } from '../registry.ts'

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

async function list(ctx: CliContext) {
  const { loadScenarios, pickScenarios } = await import('../exam/scenario.ts')
  const tags = every(ctx, 'tag')
  const all = await loadScenarios(hasHome(ctx.paths) ? ctx.paths : undefined)
  const scenarios = tags.length ? pickScenarios(all, [], tags) : all
  const width = Math.max(...scenarios.map((s) => s.name.length))
  for (const s of scenarios) out(`${s.name.padEnd(width)}  ${s.title}  [${s.tags.join(', ')}]\n${' '.repeat(width)}  ${s.what}`)
  const counts = new Map<string, number>()
  for (const s of scenarios) for (const tag of s.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  out(`\n${scenarios.length} scenarios. Tags: ${[...counts].sort().map(([tag, n]) => `${tag} (${n})`).join(', ')}`)
}

async function run(ctx: CliContext) {
  const { paths } = ctx
  const reference = ctx.has('reference')
  let profile = ctx.flag('profile')
  const judge = ctx.flag('judge')
  const jobsFlag = numberFlag(ctx, 'jobs')
  const maxCostFlag = numberFlag(ctx, 'max-cost')
  const label = ctx.flag('label')
  const outFile = ctx.flag('out')
  const overlayFile = ctx.flag('config')
  const keepHome = ctx.has('keep')
  const tags = every(ctx, 'tag')
  const names = ctx.args.slice(1)
  const stray = names.find((n) => n.startsWith('--'))
  if (stray) throw Error(`"exam run" has no option ${stray}.`)
  if (reference && profile) throw Error('Give --reference or --profile, not both.')

  const home = hasHome(paths)
  let config: Config | undefined
  if (home) config = loadConfig(paths)
  if ((profile || judge) && !config) ctx.needHome()
  // With no word on how to run: a real run when a model is set up, otherwise the free one.
  if (!reference && !profile && config?.profiles.main?.model) profile = 'main'
  for (const [name, flagName] of [[profile, 'profile'], [judge, 'judge']] as const)
    if (name && !config?.profiles[name]) throw Error(`--${flagName}: there is no profile called "${name}". Known: ${Object.keys(config?.profiles ?? {}).join(', ')}.`)
  const overlay = overlayFile ? (JSON.parse(readFileSync(resolve(overlayFile), 'utf8')) as Record<string, unknown>) : undefined

  const settings = settingsOf<ExamSettings>(config ?? ({ settings: {} } as Config), 'exam')
  const jobs = Math.max(1, Math.min(8, Math.floor(jobsFlag ?? settings.jobs)))
  const maxCost = maxCostFlag ?? settings.maxCost

  const { loadScenarios, pickScenarios } = await import('../exam/scenario.ts')
  const { runScenarios } = await import('../exam/run.ts')
  const { resultsDir, saveResult, summarise, summaryText } = await import('../exam/results.ts')
  const scenarios = pickScenarios(await loadScenarios(home ? paths : undefined), names, tags)

  if (profile) {
    const p = config!.profiles[profile]!
    out(`About to run ${scenarios.length} scenario(s) with the profile "${profile}" (engine ${p.use}, ${p.model ? `model ${p.model}` : 'the engine\'s default model'}), ${jobs} at a time.`)
    out(`This calls a real model and costs money. ${maxCost > 0 ? `The run stops once it has spent ${maxCost}.` : 'There is no cost cap (--max-cost 0).'} A scenario stops after ${settings.turns} model turns, ${settings.toolCalls} tool calls or ${settings.seconds} seconds.`)
    if (judge) out(`The judge is the profile "${judge}". Its calls are real too and count toward the cap.`)
    out(`Each scenario runs in a throwaway home with a test clock. Your home (${paths.root}) is only read, for the model profiles, prompts and SOUL.md, and gets the result file.\n`)
  } else {
    out(`Reference run of ${scenarios.length} scenario(s): each scenario's own script plays the model. It is free, and it proves the scenarios and checks work, not that a model does.${!reference && !home ? ' (No model is set up, so this is the default.)' : ''}`)
    if (judge) out(`The judge is the profile "${judge}": those calls are real and cost money. ${maxCost > 0 ? `The run stops once it has spent ${maxCost}.` : ''}`)
    out()
  }

  const width = Math.max(...scenarios.map((s) => s.name.length))
  const done = await runScenarios(scenarios, {
    profile,
    judge,
    source: home ? paths : undefined,
    overlay,
    jobs,
    maxCost: profile || judge ? maxCost : 0,
    keepHome,
    caps: profile ? { turns: settings.turns, toolCalls: settings.toolCalls, seconds: settings.seconds } : undefined,
    onDone: (r) => out(`${r.status === 'passed' ? 'pass' : r.status === 'failed' ? 'FAIL' : 'skip'}  ${r.name.padEnd(width)}  ${r.status === 'skipped' ? 'not run' : `${r.checks.filter((c) => c.pass).length}/${r.checks.length} checks, ${r.turns} turn(s)${r.cost ? `, cost ${r.cost.toFixed(4)}` : ''}, ${r.seconds.toFixed(1)}s`}`),
  })
  const result = summarise(done.results, { label, profile, judge, overlay, budget: done.budget, seconds: done.seconds, source: home ? paths : undefined })
  out(`\n${summaryText(result)}`)
  const saved: string[] = []
  if (home) saved.push(saveResult(result, join(resultsDir(paths), `${result.id}.json`)))
  if (outFile) saved.push(saveResult(result, resolve(outFile)))
  out(saved.length ? `\nSaved: ${saved.join(' and ')}\nRead a failure with: exam show ${home ? result.id : outFile} <scenario>` : '\nNot saved: there is no home folder yet. Give --out <file> to keep the result.')
  process.exitCode = result.passed === result.total ? 0 : 1
}

async function show(ctx: CliContext) {
  const { findResult, listResults, scenarioText, summaryText } = await import('../exam/results.ts')
  const full = ctx.has('full')
  const [, name, scenario] = ctx.args
  if (!name) {
    const results = hasHome(ctx.paths) ? listResults(ctx.paths, 30) : []
    if (!results.length) return out('No results are saved yet. Run: exam run')
    for (const r of results) out(`${r.id}  ${r.passed}/${r.total} passed, score ${Math.round(r.score * 100)}%, ${r.reference ? 'reference' : r.model}${r.cost ? `, cost ${r.cost.toFixed(2)}` : ''}`)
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
  usage: 'exam list | run [names] [--tag T] [--reference | --profile P] [--judge P] [--jobs N] [--label L] [--max-cost N] | show [result] [scenario] | compare <a> <b>',
  summary: 'Put the assistant through its scenarios and see whether a change helped or hurt',
  group: 'Quality',
  details:
    'A scenario puts the assistant in a situation and checks what it did. "exam run" with no model set up, or with --reference, plays each scenario\'s own script in place of a model: it is free and proves the scenarios work. ' +
    'With --profile it uses a real model, which costs money: it says what it is about to do and the cost cap first, and every scenario runs in a throwaway home, never yours. ' +
    '--judge asks a second model the scenarios\' rubric questions (tone, brevity); its scores are shown apart and never decide a pass. ' +
    '--config <file> lays settings over every scenario, --out <file> also writes the result there, --keep leaves the throwaway homes on disk. ' +
    'Results are saved in the home under exam/results/. "exam show" prints one ("last" is the newest; add a scenario name to read what happened, --full for everything), and "exam compare" sets two side by side.',
  examples: ['exam list', 'exam run', 'exam run --tag safety', 'exam run morning-brief --profile main --label before', 'exam run --profile main --judge cheap --max-cost 2', 'exam show last morning-brief', 'exam compare before after'],
  async run(ctx) {
    const verb = ctx.args[0] ?? 'list'
    try {
      if (verb === 'list') await list(ctx)
      else if (verb === 'run') await run(ctx)
      else if (verb === 'show') await show(ctx)
      else if (verb === 'compare') await compareRuns(ctx)
      else throw Error(`"exam" does not know "${verb}". Use: exam list, exam run, exam show, exam compare.`)
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e))
      process.exitCode = 1
    }
  },
})

// --- the dashboard ----------------------------------------------------------------------------------

registerRoute('GET', '/api/exam/scenarios', async ({ assistant }) => {
  const { loadScenarios } = await import('../exam/scenario.ts')
  return { scenarios: (await loadScenarios(assistant.paths)).map((s) => ({ name: s.name, title: s.title, what: s.what, tags: s.tags })) }
})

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

registerCommand({
  name: 'exam',
  description: 'How the last exam run went. Runs are started from the terminal.',
  run: async (assistant) => {
    const { listResults } = await import('../exam/results.ts')
    const [last] = listResults(assistant.paths, 1)
    if (!last) return 'No exam has been run yet. From the terminal: node main.ts exam run'
    const tags = Object.entries(last.byTag).filter(([, t]) => t.passed < t.total).map(([tag, t]) => `${tag} ${t.passed}/${t.total}`)
    return `Last exam, ${last.id}: ${last.passed} of ${last.total} scenarios passed, score ${Math.round(last.score * 100)}% (${last.reference ? 'reference scripts, no model' : last.model}${last.cost ? `, cost ${last.cost.toFixed(2)}` : ''}).${tags.length ? ` Not all passing: ${tags.join(', ')}.` : ''}\nRead it with: node main.ts exam show ${last.id}`
  },
})
