// The command line's core commands: init, doctor, models, check, prompt, ask and start.
// Each is one command() call (src/cli/io.ts), so a part adds its own the same way
// (src/parts/cli-*.ts) and main.ts stays a few lines. The longer pieces of work live in
// src/cli/: doctor.ts (the checks), models.ts (what an engine can use), extensions.ts.

import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Assistant } from './assistant.ts'
import { flag, listOption, noStrayOptions, numberOption, option } from './cli/args.ts'
import { examine, signInHelp } from './cli/doctor.ts'
import { command, EXIT, fail, io, json, misuse, needHome, next, out, paint, prog, table } from './cli/io.ts'
import { askEngine, modelsInUse, modelState, providerOf } from './cli/models.ts'
import { changeLines, presetNames, presetProblems } from './cli/presets.ts'
import { explainProblems, fullDefaults, readObject } from './cli/settings.ts'
import { ConfigError, loadConfig, loadPolicy } from './config.ts'
import { builtinPrompts, initHome, promptFile, writeSchemas, type Paths } from './home.ts'
import { layersOf } from './layers.ts'
import { stateBlock, systemPrompt } from './prompt.ts'
import { engineNames, sectionList, wakeFor } from './registry.ts'
import { startServer } from './server.ts'
import type { EventRow } from './store.ts'

command({
  name: 'init',
  group: 'Set up',
  usage: 'init [--name N] [--owner N] [--timezone TZ] [--preset NAME[,NAME]]',
  summary: 'Create the home folder (default ~/.assistant) with editable defaults, asking nothing',
  details:
    'It writes the folders, config.json, policy.json and the first memory files, and never overwrites what is there. "setup" does the same and then asks about the model, quiet hours and the rest; use that unless a script only needs the folder. ' +
    '--preset names the presets the new assistant is built from (a whole character, or several stacked, each over the one before). A preset that is not installed is refused with the list of the ones that are, and nothing is made.',
  examples: ['init', 'init --name Nyx --owner Mischa --timezone Europe/Amsterdam', 'init --preset chief-of-staff,short-answers', 'init --home ~/work-assistant'],
  run({ paths, args }) {
    const over: Record<string, unknown> = {}
    for (const key of ['name', 'owner', 'timezone']) {
      const value = option(args, key)
      if (value) over[key] = value
    }
    const typed = listOption(args, 'preset')
    noStrayOptions(args, 'init')
    const presets = typed ? presetNames(typed) : []
    if (typed) {
      // Checked the way the settings will load, before a single file is written.
      const found = presetProblems(paths, presets, existsSync(paths.config) ? undefined : over)
      if (found.length) misuse(`Nothing was made.\n${found.join('\n')}`)
      if (presets.length) over.presets = presets
    }
    const existed = existsSync(paths.config)
    const made = initHome(paths, over)
    out(made.length ? `Created:\n${made.map((f) => `  ${f}`).join('\n')}` : `Already set up at ${paths.root}. Nothing was changed.`)
    if (presets.length && !existed) out(`\nBuilt from ${presets.join(', then ')}:\n${changeLines(paths.root, presets).join('\n')}`)
    // init never changes a home that exists, so presets asked for there are not applied. Say how to.
    else if (typed && existed) out(`The presets were not changed: init never touches settings that exist. To change them: ${next(paths, `setup --yes --preset ${presets.join(',') || 'none'}`)}`)
    out(`\nNext:\n  1. Give it a model. ${signInHelp(paths)}\n  2. Choose its character, the model and the rest: ${next(paths, 'setup')}\n  3. Check it: ${next(paths, 'doctor')}\n  4. Start it: ${next(paths, 'start')}`)
  },
})

const MARK = { ok: 'ok      ', warning: 'warning ', problem: 'problem ' } as const

command({
  name: 'doctor',
  group: 'Set up',
  usage: 'doctor [--json]',
  summary: 'Check the setup line by line (ok, warning or problem) and say what to do next',
  details:
    'It checks Node, the settings and rules files, every model profile and where it is used, the keys the settings name, the channels, and the extensions in the home: each extension is loaded without starting anything, and what it registers is listed, or the error with the file and line. ' +
    'A warning runs but probably not the way you want. A problem means something will not work, and the command ends with exit code 1. The last line names the single most useful next step. No model is called.',
  examples: ['doctor', 'doctor --json', 'doctor --home ~/work-assistant'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    noStrayOptions(args, 'doctor')
    needHome(paths)
    const found = await examine(paths)
    const broken = found.findings.some((f) => f.level === 'problem')
    if (asJson) json({ ok: !broken, findings: found.findings, next: found.next, running: found.running })
    else {
      const color = { ok: paint.green, warning: paint.yellow, problem: paint.red }
      // Lines after the first of a finding sit under its text, not under its mark.
      for (const f of found.findings) out(`${color[f.level](MARK[f.level])}${f.text.split('\n').join(`\n${' '.repeat(MARK.ok.length)}`)}`)
      const count = (level: string) => found.findings.filter((f) => f.level === level).length
      out(`\n${broken ? `${count('problem')} of these will stop it from working.` : count('warning') ? `It will run. ${count('warning')} ${count('warning') === 1 ? 'thing deserves' : 'things deserve'} a look.` : 'Everything checks out.'}`)
      out(`Next: ${found.next}`)
    }
    if (broken) io().exit(EXIT.failed)
  },
})

command({
  name: 'models',
  group: 'Set up',
  usage: 'models [text] [--all] [--engine NAME] [--json]',
  summary: 'The models you can use with your logins and keys, by provider, and which ones the lanes use',
  details:
    'Without a word it gives one line per provider: how many of its models can be used now, and which providers still need a login or a key. Give part of a name (a provider, "mini", "gpt-5") to list the models that match; --all lists every usable model. ' +
    'A star marks a model your settings name, with where it is used. Nothing is called: the list comes from what the engine knows and the logins and keys it finds.',
  examples: ['models', 'models openai', 'models mini', 'models --all', 'models --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const all = flag(args, 'all')
    const only = option(args, 'engine')
    noStrayOptions(args, 'models')
    if (only && !engineNames().includes(only)) misuse(`There is no engine called "${only}". The engines are: ${engineNames().join(', ')}.`)
    const words = args.map((w) => w.toLowerCase())
    const config = existsSync(paths.config) ? loadConfig(paths) : fullDefaults()
    const inUse = modelsInUse(config)
    const report: Record<string, unknown> = {}
    for (const engine of only ? [only] : engineNames()) {
      const models = await askEngine(engine, paths, config)
      if (models.error) {
        if (asJson) report[engine] = { error: models.error }
        else out(`${engine}: could not be asked for its models: ${models.error}`)
        continue
      }
      const usable = new Set(models.usable)
      const known = models.known ?? models.usable
      const matches = (model: string) => words.every((w) => model.toLowerCase().includes(w))
      if (asJson) {
        report[engine] = { usable: models.usable.filter(matches), needLogin: known.filter((m) => !usable.has(m) && matches(m)), used: Object.fromEntries([...inUse].map(([model, use]) => [model, { ...use, state: modelState(model, models) }])) }
        continue
      }
      const providers = [...new Set(known.map(providerOf))].sort()
      const ofProvider = (provider: string, from: Iterable<string>) => [...from].filter((m) => providerOf(m) === provider)
      const mark = (model: string) => {
        const use = inUse.get(model)
        return use ? `${paint.green('*')} ${model.slice(providerOf(model).length + 1)}   ${paint.dim(`used by ${[...new Set(use.where)].join(', ') || `profile "${use.profiles.join('", "')}", which nothing uses`}`)}` : `  ${model.slice(providerOf(model).length + 1)}`
      }
      out(`${paint.bold(engine)}: ${usable.size} ${usable.size === 1 ? 'model' : 'models'} can be used with the logins and keys present${models.known ? `, of ${known.length} it knows` : ''}.`)
      if (!usable.size) out(`\nNone yet. ${signInHelp(paths)}`)

      const listing = words.length > 0 || all || usable.size <= 40
      if (listing) {
        let shown = 0
        const locked: string[] = []
        for (const provider of providers) {
          const can = ofProvider(provider, usable).filter(matches)
          const cannot = ofProvider(provider, known).filter((m) => !usable.has(m) && matches(m))
          if (can.length) out(`\n${paint.bold(provider)} (${can.length} usable)\n${can.sort().map(mark).join('\n')}`)
          // A match that needs a login is worth a mention: it may be the one they are looking for.
          else if (cannot.length && words.length) locked.push(`${provider} (${cannot.length})`)
          shown += can.length
        }
        if (locked.length) out(`\n${shown ? 'Also matching' : `Nothing usable matches "${args.join(' ')}". Matching`}, but with no login or key yet: ${locked.join(', ')}.`)
        else if (!shown) out(`\nNothing matches "${args.join(' ')}". "${next(paths, 'models')}" lists the providers.`)
        const noLogin = providers.filter((provider) => !ofProvider(provider, usable).length)
        if (!words.length && noLogin.length) out(paint.dim(`\nNo login or key yet for: ${noLogin.join(', ')}.`))
      } else {
        const rows = providers.map((p) => ({ provider: p, can: ofProvider(p, usable).length, known: ofProvider(p, known).length }))
        out(`\n${table(rows.filter((r) => r.can).map((r) => [`  ${r.provider}`, `${r.can} usable`]))}`)
        const locked = rows.filter((r) => !r.can)
        if (locked.length) out(paint.dim(`\nNo login or key yet for: ${locked.map((r) => r.provider).join(', ')}.`))
      }

      // What the settings use, whatever the filter: this is the part that decides whether it runs.
      const lines: string[][] = []
      for (const [name, profile] of Object.entries(config.profiles)) {
        if (profile.use !== engine) continue
        const where = [...inUse.get(profile.model ?? '')?.where ?? []]
        const lanes = Object.entries(config.lanes).filter(([, l]) => l.profile === name).map(([lane]) => lane)
        const state = profile.model ? modelState(profile.model, models) : undefined
        const note = !profile.model ? `no model chosen: ${engine} picks one itself` : state === 'usable' ? 'usable' : state === 'unknown' ? paint.red(`${engine} does not know this model`) : paint.red(`needs a login or key for ${providerOf(profile.model)}`)
        lines.push([`  ${name}`, profile.model ?? '(none)', lanes.length ? `lanes: ${lanes.join(', ')}` : where.length ? '' : 'not used by a lane', note])
      }
      if (lines.length) out(`\nYour profiles:\n${table(lines)}`)
      out(paint.dim(`\n${listing ? '' : `List some: ${next(paths, 'models <part of a name>')}   or all of them: ${next(paths, 'models --all')}\n`}Choose one: ${next(paths, 'config set profiles.main.model <provider/id>')}   or in chat: /model <provider/id>`))
    }
    if (asJson) json(report)
  },
})

command({
  name: 'check',
  group: 'Settings and rules',
  usage: 'check',
  summary: 'Check config.json and policy.json, and refresh the schema files beside them',
  details: 'It reads both files the way the running assistant does and lists every problem with the setting it is about. "doctor" checks more: models, keys, channels and extensions.',
  examples: ['check', 'check --home ~/work-assistant'],
  run({ paths, args }) {
    noStrayOptions(args, 'check')
    needHome(paths)
    writeSchemas(paths)
    let bad = false
    for (const load of [loadConfig, loadPolicy]) {
      try {
        load(paths)
      } catch (e) {
        if (!(e instanceof ConfigError)) throw e
        bad = true
        const shown = load === loadConfig ? explainProblems(e.problems, readObject(paths.config) ?? {}, fullDefaults(), (line) => next(paths, line)) : e.problems
        out(`${e.file} has ${shown.length === 1 ? 'a problem' : `${shown.length} problems`}:\n${shown.map((p) => `  ${p}`).join('\n')}`)
      }
    }
    if (bad) return io().exit(EXIT.failed)
    out(`Settings and rules are fine. For the models, keys and extensions too: ${next(paths, 'doctor')}`)
  },
})

/**
 * Every prompt file this home can read, with the layer the one in force comes from: a preset
 * of a mode that is on, the home's own prompts/ folder, one of its presets, or built in.
 * This is what answers "why is my preset's prompt not used": the home's own file wins.
 */
function promptLayers(paths: Paths): { name: string; file: string; from: string }[] {
  const { under, over } = layersOf(paths.root)
  const names = new Set<string>()
  for (const dir of [builtinPrompts, paths.prompts, ...[...under, ...over].map((p) => join(p.dir, 'prompts'))])
    if (statSync(dir, { throwIfNoEntry: false })?.isDirectory()) for (const file of readdirSync(dir)) if (file.endsWith('.md')) names.add(file)
  return [...names].sort().map((name) => ({ name, ...promptFile(paths, name) }))
}

/** The lines "prompt" prints about where the words come from: one per file that is not the built-in one, and a count of the rest. */
function promptLayerLines(paths: Paths, always: string[] = []): string {
  const all = promptLayers(paths)
  const shown = all.filter((p) => p.from !== 'built in' || always.includes(p.name))
  const rest = all.length - shown.length
  const rows = [...shown.map((p) => [`  ${p.name}`, p.from, p.file]), ...(rest ? [[`  ${shown.length ? `the other ${rest}` : `all ${rest}`}`, 'built in', builtinPrompts]] : [])]
  return `# Prompt files, and the layer each comes from (a mode's preset wins over the home's own file, which wins over its presets, which win over the built-in one)\n${table(rows)}`
}

command({
  name: 'prompt',
  group: 'See what it is doing',
  usage: 'prompt [--lane L] | prompt --routine NAME',
  summary: 'Print exactly what the model is told: the system prompt and the state, or a routine\'s whole turn',
  details:
    'Without options it prints the prompt sections, the system prompt for the chat lane and the state block that opens a turn. --lane picks another lane. ' +
    '--routine prints what that routine\'s turn would be told right now: the system prompt of its lane, the state block, and its prompt file with every {{placeholder}} filled in. ' +
    'It reads the home as it is and calls no model, so it is the way to check an edit to a prompt file before the routine runs. The assistant need not be running. ' +
    'It also lists the prompt files with the layer each comes from (the home, a preset by name, or built in), which shows at a glance when a file in the home hides a preset\'s. Modes are switched in the running assistant, so a mode\'s presets are not counted here. ' +
    'Placeholders every prompt file may use: {{name}}, {{owner}}, {{timezone}}, {{home}}, {{state}}, {{workspace}}, {{areas}}. system.md also has {{initiative}}. A routine\'s file also has {{day}}, {{today}}, {{taste}} and {{area}}. docs/map.md lists them all.',
  examples: ['prompt', 'prompt --lane background', 'prompt --routine morning', 'prompt --routine sweep | less'],
  async run({ paths, args }) {
    const laneGiven = option(args, 'lane')
    const routineName = option(args, 'routine')
    noStrayOptions(args, 'prompt')
    needHome(paths)
    const assistant = new Assistant({ paths })
    try {
      const { config } = assistant
      const routine = routineName === undefined ? undefined : config.routines[routineName]
      if (routineName !== undefined && !routine) misuse(`There is no routine called "${routineName}". The routines are: ${Object.keys(config.routines).join(', ') || 'none'}.`)
      const lane = laneGiven ?? routine?.lane ?? 'chat'
      if (!config.lanes[lane]) misuse(`There is no lane called "${lane}". The lanes are: ${Object.keys(config.lanes).join(', ')}.`)
      // Extensions add sections too, so they are loaded the way a start loads them.
      const loaded = await assistant.loadExtensions()
      const failed = existsSync(paths.extensions) ? readdirSync(paths.extensions).filter((f) => /\.(ts|mjs|js)$/.test(f) && !loaded.includes(f)) : []
      if (failed.length) io().err(`Not loaded, so anything ${failed.length === 1 ? 'it adds' : 'they add'} to the prompt is missing: ${failed.join(', ')}. See why: ${next(paths, 'doctor')}`)

      const profile = assistant.profile(lane, routine?.profile)
      if (!routine) {
        out(`# Sections (leave one out with: ${next(paths, 'config set prompt.without \'["<name>"]\'')})\n${sectionList().map((s) => `  ${s.where.padEnd(6)} ${String(s.order).padStart(4)}  ${s.name}`).join('\n')}\n`)
        out(`${promptLayerLines(paths, ['system.md'])}\n`)
        out(`# System prompt, lane "${lane}" (model: ${profile.model ?? 'the engine\'s own default'})\n\n${systemPrompt(assistant, lane)}\n`)
        out(`# State block at the start of a fresh turn\n\n${stateBlock(assistant, { lane, fresh: true })}`)
        return
      }
      // The routine's file comes from whichever layer has it: the home, one of its presets, or the built-in prompts.
      let words: { file: string; from: string }
      try {
        words = promptFile(paths, routine.prompt)
      } catch {
        fail(`The "${routineName}" routine names the prompt file ${routine.prompt}, and there is no such file in ${paths.prompts}, in a preset of this home or among the built-in prompts.`)
      }
      const mine = join(paths.prompts, routine.prompt)
      const wake = wakeFor('routine')
      if (!wake) fail('Nothing handles routines here: the part that does was left out.')
      // The sweep takes turns through the areas and remembers whose turn it was. Looking must not use up a turn.
      const turn = assistant.store.kv('areas:last')
      const now = assistant.clock.now()
      // A stand-in for the event the routine would run as: nothing is put in the queue.
      const event = { id: 0, kind: 'routine', lane, body: '{}', status: 'running', due: now, created: now, started: now, finished: null, attempts: 1, session: null, result: null, error: null } as unknown as EventRow
      const plan = wake(assistant, event, { name: routineName, prompt: routine.prompt, profile: routine.profile, asked: true })
      if (turn === undefined) assistant.store.delKv('areas:last')
      else assistant.store.setKv('areas:last', turn)
      const when = routine.cron ? `at "${routine.cron}"` : `every ${routine.everyMinutes} minutes`
      out(`# Routine "${routineName}": runs ${when}${routine.enabled ? '' : ' (switched off)'} in the ${lane} lane, model ${profile.model ?? 'the engine\'s own default'}`)
      out(`# Its words: ${words.from === 'home' ? `${words.file} (from the home, which wins over every preset and the built-in file)` : `${words.from === 'built in' ? `the built-in prompts/${routine.prompt}` : `${words.file} (from ${words.from})`} (copy it to ${mine} to change it)`}\n`)
      out(`${promptLayerLines(paths, ['system.md', routine.prompt])}\n`)
      out(`# System prompt, lane "${lane}"\n\n${systemPrompt(assistant, lane)}\n`)
      out(`# What the turn is told: the state block, then the prompt file with its placeholders filled in\n\n${stateBlock(assistant, { lane, event, fresh: true })}\n\n${plan.prompt}`)
      out(paint.dim('\n# Not shown: what parts add at the moment a turn runs, such as notes recalled from memory.'))
    } finally {
      assistant.store.close()
    }
  },
})

command({
  name: 'ask',
  group: 'Talk to it',
  usage: 'ask "<message>"',
  summary: 'One message from the terminal, without the running assistant',
  details: 'It starts an assistant in this terminal, sends the message, prints the answer and stops. This calls the model. When the assistant is already running, use "send" or "chat" instead, so two do not work in one home at once.',
  examples: ['ask "What is in my notes about the move?"'],
  async run({ paths, args }) {
    needHome(paths)
    const text = args.join(' ').trim()
    if (!text) misuse(`Usage: ${prog()} ask "<message>"`)
    const assistant = new Assistant({ paths })
    await assistant.loadExtensions()
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    let asking = Promise.resolve()
    assistant.subscribe((live) => {
      if (live.type === 'delta' && live.lane === 'chat') process.stdout.write(live.text)
      else if (live.type === 'tool' && live.lane === 'chat') process.stdout.write(`\n  · ${live.text.slice(0, 160)}\n`)
      else if (live.type === 'message' && live.message.role === 'note') console.error(`\n${live.message.text}`)
      else if (live.type === 'changed' && (live.what === 'approvals' || live.what === 'questions'))
        asking = asking.then(async () => {
          for (const card of assistant.cards()) {
            if (card.type === 'approval') {
              const answer = (await rl.question(`\n  Needs your yes: ${card.summary}\n${card.detail ? card.detail.split('\n').map((l) => `    ${l}`).join('\n') + '\n' : ''}  ${card.reason}\n  Approve? [y/N] `)).trim().toLowerCase()
              assistant.decide(card.id, answer === 'y' || answer === 'yes' ? 'approve' : 'decline')
            } else if (card.type === 'question') {
              const options = card.options.map((o, i) => `    ${i + 1}. ${o}`).join('\n')
              const answer = (await rl.question(`\n  ${card.question}\n${options ? options + '\n' : ''}  > `)).trim()
              const picked = card.options[+answer - 1]
              if (picked || answer) assistant.answer(card.id, picked ?? answer)
            }
          }
        })
    })
    assistant.receive(text, 'terminal')
    await assistant.settle()
    await asking
    rl.close()
    out()
    await assistant.stop(0)
  },
})

command({
  name: 'start',
  group: 'Run it',
  usage: 'start [--port N] [--host H]',
  summary: 'Run the assistant and its dashboard in this terminal',
  details:
    'It prints the dashboard link, which signs your browser in, and says which extensions it loaded. Ctrl+C stops it; what it was doing is picked up at the next start. ' +
    '--port and --host apply to this run only: to change them for good, set "port" and "host" in the settings. To keep it running in the background, see "service".',
  examples: ['start', 'start --port 7460', 'start --home ~/work-assistant --port 7460'],
  async run({ paths, args }) {
    const host = option(args, 'host')
    const port = numberOption(args, 'port')
    noStrayOptions(args, 'start')
    needHome(paths)
    const assistant = new Assistant({ paths })
    const server = await startServer(assistant, { host, port })
    const since = assistant.clock.now()
    await assistant.start()
    const flags = `${port !== undefined && port !== assistant.config.port ? ` --port ${port}` : ''}`
    out(`${assistant.config.name} is running.\n\n  Dashboard: ${server.url}?key=${server.key}\n  Home:      ${paths.root}`)
    // An extension that fails to load is only written to the activity log by the start itself. Say it here too.
    const files = existsSync(paths.extensions) ? readdirSync(paths.extensions).filter((f) => /\.(ts|mjs|js)$/.test(f)).sort() : []
    const failures = assistant.store.activity(100, since).filter((a) => a.kind === 'error' && /^Extension \S+ failed to load/.test(a.text))
    const failed = (file: string) => failures.find((a) => a.text.startsWith(`Extension ${file} `))
    if (files.some((f) => !failed(f))) out(`  Extensions: ${files.filter((f) => !failed(f)).join(', ')}`)
    for (const file of files) if (failed(file)) out(paint.red(`  ${failed(file)!.text}\n  It runs without that extension. Where it fails: ${next(paths, 'doctor')}`))
    out(`\nTalk to it from another terminal: ${next(paths, `chat${flags}`)}\nCtrl+C stops it. What it was doing is picked up at the next start.`)
    let closing = false
    const shutdown = async () => {
      if (closing) return
      closing = true
      await server.close()
      await assistant.stop(20_000)
      process.exit(0)
    }
    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
  },
})
