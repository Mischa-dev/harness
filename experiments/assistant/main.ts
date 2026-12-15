#!/usr/bin/env node
// The command line: init, start, ask, doctor, models.

import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Assistant } from './src/assistant.ts'
import { createEngine } from './src/engine.ts'
import './src/engines.ts'
import { initHome, loadConfig, loadPolicy, resolvePaths, type Config, type Lane } from './src/home.ts'
import { startServer } from './src/server.ts'
import { telegramChannel } from './src/telegram.ts'

const args = process.argv.slice(2)
const command = args.shift() ?? 'help'
const flag = (name: string): string | undefined => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args.splice(at, 2)[1] : undefined
}
const paths = resolvePaths(flag('home'))
const needHome = () => {
  if (!existsSync(paths.config) && process.env.AGENTOS_CONTRACT !== '1') {
    console.error(`No assistant at ${paths.root} yet. Run: node main.ts init`)
    process.exit(1)
  }
}

const help = `Usage: node main.ts <command> [--home <folder>]

  init [--name N] [--owner N] [--timezone TZ]   Create the home folder (default ~/.assistant) with editable defaults
  start [--port N] [--host H]                   Run the assistant and its dashboard
  ask "<message>"                               One message from the terminal, no dashboard
  doctor                                        Check the setup: home, engines, logins
  models                                        List the models Pi can use with your logins and keys
`

async function main() {
  if (command === 'init') {
    const over: Partial<Config> = {}
    const name = flag('name')
    const owner = flag('owner')
    const timezone = flag('timezone')
    if (name) over.name = name
    if (owner) over.owner = owner
    if (timezone) over.timezone = timezone
    const made = initHome(paths, over)
    console.log(made.length ? `Created:\n${made.map((f) => `  ${f}`).join('\n')}` : `Already set up at ${paths.root}. Nothing was changed.`)
    console.log(`\nNext:\n  1. Sign Pi in to a model once: npx pi, then /login (your ChatGPT/Codex login works), or set an API key such as ANTHROPIC_API_KEY.\n  2. node main.ts doctor\n  3. node main.ts start`)
    return
  }

  if (command === 'doctor') {
    needHome()
    const config = loadConfig(paths)
    const policy = loadPolicy(paths)
    const major = +process.versions.node.split('.')[0]!
    const line = (ok: boolean, text: string) => console.log(`${ok ? 'ok  ' : 'FAIL'}  ${text}`)
    line(major > 22 || process.versions.node.localeCompare('22.18.0', undefined, { numeric: true }) >= 0, `Node ${process.versions.node} (needs 22.18 or newer)`)
    line(true, `Home ${paths.root}: ${config.name} for ${config.owner}, ${config.timezone}, initiative ${config.initiative}, rules "${policy.mode}"`)
    let good = true
    for (const lane of ['chat', 'background'] as Lane[]) {
      const choice = config.engines[lane]
      try {
        const engine = await createEngine(choice.use, { paths, config })
        const check = (await engine.check?.(choice)) ?? { ok: true, detail: 'no check' }
        good &&= check.ok
        line(check.ok, `${lane}: engine "${choice.use}", ${check.detail}`)
      } catch (e) {
        good = false
        line(false, `${lane}: ${e instanceof Error ? e.message : e}`)
      }
    }
    for (const [name, server] of Object.entries(config.mcp)) line(true, `Connected tool server "${name}": ${server.url ?? server.command}`)
    if (config.telegram) line(!!process.env[config.telegram.tokenEnv], `Telegram: token in ${config.telegram.tokenEnv}`)
    process.exitCode = good ? 0 : 1
    return
  }

  if (command === 'models') {
    const { PiEngine } = await import('./src/engine-pi.ts')
    const models = await new PiEngine({ paths, config: loadConfig(paths) }).listModels()
    console.log(models.length ? models.join('\n') : 'None yet. Run "npx pi", then /login, or set an API key.')
    console.log('\nPick one per lane in config.json, for example: "engines": { "chat": { "use": "pi", "model": "<provider/id>" } }')
    return
  }

  if (command === 'ask') {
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
      else if (live.type === 'changed' && live.what === 'approvals')
        asking = asking.then(async () => {
          for (const card of assistant.cards()) {
            if (card.type !== 'approval') continue
            const answer = (await rl.question(`\n  Needs your yes: ${card.summary}\n  ${card.reason}\n  Approve? [y/N] `)).trim().toLowerCase()
            assistant.decide(card.id, answer === 'y' || answer === 'yes' ? 'approve' : 'decline')
          }
        })
    })
    assistant.receive(text, 'terminal')
    await assistant.settle()
    await asking
    rl.close()
    console.log()
    await assistant.stop(0)
    return
  }

  if (command === 'start') {
    needHome()
    const assistant = new Assistant({ paths })
    if (assistant.config.telegram) assistant.addChannel(telegramChannel(assistant.config.telegram))
    const port = flag('port')
    const server = await startServer(assistant, { host: flag('host'), port: port ? +port : undefined })
    await assistant.start()
    console.log(`${assistant.config.name} is running.\n\n  Dashboard: ${server.url}?key=${server.key}\n  Home:      ${paths.root}\n\nCtrl+C stops it. What it was doing is picked up at the next start.`)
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
    return
  }

  console.log(help)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
