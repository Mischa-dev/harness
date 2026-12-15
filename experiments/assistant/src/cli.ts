// The command line's own commands. Each is one registerCli call, so a part adds its own
// the same way (src/parts/*.ts) and main.ts stays a few lines.

import { createInterface } from 'node:readline/promises'
import { Assistant } from './assistant.ts'
import { ConfigError, loadConfig, loadPolicy } from './config.ts'
import { initHome, writeSchemas } from './home.ts'
import { stateBlock, systemPrompt } from './prompt.ts'
import { channelKindNames, cliList, createEngine, engineNames, registerCli, sectionList } from './registry.ts'
import { startServer } from './server.ts'

const out = (text = '') => console.log(text)

registerCli({
  name: 'init',
  group: 'Set up',
  usage: 'init [--name N] [--owner N] [--timezone TZ]',
  summary: 'Create the home folder (default ~/.assistant) with editable defaults',
  run({ paths, flag }) {
    const over: Record<string, unknown> = {}
    for (const key of ['name', 'owner', 'timezone']) {
      const value = flag(key)
      if (value) over[key] = value
    }
    const made = initHome(paths, over)
    out(made.length ? `Created:\n${made.map((f) => `  ${f}`).join('\n')}` : `Already set up at ${paths.root}. Nothing was changed.`)
    out(`\nNext:\n  1. Sign Pi in to a model once: npx pi, then /login (your ChatGPT/Codex login works), or set an API key such as ANTHROPIC_API_KEY.\n  2. node main.ts doctor\n  3. node main.ts start`)
  },
})

registerCli({
  name: 'doctor',
  group: 'Set up',
  usage: 'doctor',
  summary: 'Check the setup: settings, rules, models, channels',
  async run({ paths, needHome }) {
    needHome()
    let good = true
    const line = (ok: boolean, text: string) => {
      good &&= ok
      out(`${ok ? 'ok  ' : 'FAIL'}  ${text}`)
    }
    line(process.versions.node.localeCompare('22.18.0', undefined, { numeric: true }) >= 0, `Node ${process.versions.node} (needs 22.18 or newer)`)
    let config
    try {
      config = loadConfig(paths)
      line(true, `Settings: ${config.name} for ${config.owner}, ${config.timezone}, initiative ${config.initiative}`)
    } catch (e) {
      line(false, e instanceof Error ? e.message : String(e))
      process.exitCode = 1
      return
    }
    try {
      line(true, `Rules: "${loadPolicy(paths).mode}"`)
    } catch (e) {
      line(false, e instanceof Error ? e.message : String(e))
    }
    // Each profile once, with the lanes that use it.
    for (const [name, profile] of Object.entries(config.profiles)) {
      const lanes = Object.entries(config.lanes).filter(([, l]) => l.profile === name).map(([lane]) => lane)
      const used = lanes.length ? `used by ${lanes.join(', ')}` : 'not used by a lane'
      try {
        const engine = await createEngine(profile.use, { paths, config })
        const check = (await engine.check?.(profile)) ?? { ok: true, detail: 'no check' }
        line(check.ok || !lanes.length, `Profile "${name}" (${used}): engine "${profile.use}", ${check.detail}`)
      } catch (e) {
        line(!lanes.length, `Profile "${name}" (${used}): ${e instanceof Error ? e.message : e}`)
      }
    }
    for (const [name, server] of Object.entries(config.mcp)) line(true, `Connected tool server "${name}": ${server.url ?? server.command}${server.enabled === false ? ' (off)' : ''}`)
    for (const [name, channel] of Object.entries(config.channels)) {
      const known = channelKindNames().includes(channel.kind)
      const tokenEnv = (channel as Record<string, unknown>).tokenEnv
      const env = typeof tokenEnv === 'string' ? tokenEnv : undefined
      line(known && (!env || !!process.env[env]), `Channel "${name}": ${known ? channel.kind : `unknown kind "${channel.kind}" (known: ${channelKindNames().join(', ')})`}${env ? `, token in ${env}${process.env[env] ? '' : ' (not set)'}` : ''}`)
    }
    out(`\nEngines: ${engineNames().join(', ')}. Commands: ${cliList().map((c) => c.name).join(', ')}.`)
    process.exitCode = good ? 0 : 1
  },
})

registerCli({
  name: 'models',
  group: 'Set up',
  usage: 'models',
  summary: 'List the models each engine can use with your logins and keys',
  async run({ paths }) {
    const config = loadConfig(paths)
    for (const name of engineNames()) {
      const engine = await createEngine(name, { paths, config })
      const models = (await engine.listModels?.()) ?? []
      out(`${name}:`)
      out(models.length ? models.map((m) => `  ${m}`).join('\n') : '  None yet. Run "npx pi", then /login, or set an API key.')
    }
    out('\nPick one in config.json, for example: "profiles": { "main": { "use": "pi", "model": "<provider/id>" } }\nor from chat: /model <provider/id>')
  },
})

registerCli({
  name: 'check',
  group: 'Settings and rules',
  usage: 'check',
  summary: 'Check config.json and policy.json, and refresh the schema files beside them',
  run({ paths, needHome }) {
    needHome()
    writeSchemas(paths)
    let bad = false
    for (const load of [loadConfig, loadPolicy]) {
      try {
        load(paths)
      } catch (e) {
        bad = true
        out(e instanceof ConfigError ? e.message : String(e))
      }
    }
    if (!bad) out('Settings and rules are fine.')
    process.exitCode = bad ? 1 : 0
  },
})

registerCli({
  name: 'prompt',
  group: 'See what it is doing',
  usage: 'prompt [--lane L]',
  summary: 'Print exactly what the model is told, section by section',
  run({ paths, flag, needHome }) {
    needHome()
    const lane = flag('lane') ?? 'chat'
    const assistant = new Assistant({ paths })
    out(`# Sections (leave one out with "prompt": { "without": [...] } in config.json)\n${sectionList().map((s) => `  ${s.where.padEnd(6)} ${String(s.order).padStart(4)}  ${s.name}`).join('\n')}\n`)
    out(`# System prompt, lane "${lane}"\n\n${systemPrompt(assistant, lane)}\n`)
    out(`# State block at the start of a fresh turn\n\n${stateBlock(assistant, { lane, fresh: true })}`)
    assistant.store.close()
  },
})

registerCli({
  name: 'ask',
  group: 'Talk to it',
  usage: 'ask "<message>"',
  summary: 'One message from the terminal, no dashboard',
  async run({ paths, args, needHome }) {
    needHome()
    const text = args.join(' ').trim()
    if (!text) return console.error('Usage: node main.ts ask "<message>"')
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

registerCli({
  name: 'start',
  group: 'Run it',
  usage: 'start [--port N] [--host H]',
  summary: 'Run the assistant and its dashboard',
  async run({ paths, flag, needHome }) {
    needHome()
    const assistant = new Assistant({ paths })
    const port = flag('port')
    const server = await startServer(assistant, { host: flag('host'), port: port ? +port : undefined })
    await assistant.start()
    out(`${assistant.config.name} is running.\n\n  Dashboard: ${server.url}?key=${server.key}\n  Home:      ${paths.root}\n\nCtrl+C stops it. What it was doing is picked up at the next start.`)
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
