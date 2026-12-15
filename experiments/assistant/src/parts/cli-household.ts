// "household": several people, each with an assistant of their own on this machine.
//
// One assistant serves one person. A household is not one assistant with several users: it is
// several homes side by side, each with its own database, memory, rules, dashboard key, port
// and service, so nobody's messages are ever in a place another person's assistant can read.
// This command makes that easy to set up and checks that it stays true:
//
//   household add <name>         make that person's home if it is missing, on a free port;
//                                --preset gives that person's assistant its own character
//   household list               each person: home, port, presets, running or not
//   household service <verb>     the service command, once per person, each under their own name
//   household check [--fix]      what would let one person's assistant, or one person, reach another's,
//                                and (as warnings) what separate homes under one account cannot protect
//   household pair <a> <b>       let two people's assistants pass requests to each other (docs/household.md)
//   household remove <name>      take a person off the list (their home is left alone)
//
// The list of people is a small file (default ~/.assistant-household.json, or --file) with
// names, home folders, ports and addresses. No command here prints or copies a dashboard key;
// "pair" makes a new secret for the two homes and writes it to their key files without showing it.
// The file itself and the checks are in src/handoff/household.ts.
//
// To add a verb: add a branch in run() below and a line to the usage.

import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { flag, listOption, noStrayOptions, numberOption, option } from '../cli/args.ts'
import { ensureEnvFile, envFile, setEnv } from '../cli/envfile.ts'
import { command, fail, json, misuse, out, paint, prog, table } from '../cli/io.ts'
import { changeLines, presetNames, presetProblems } from '../cli/presets.ts'
import { readObject } from '../cli/settings.ts'
import { loadConfig, type Config } from '../config.ts'
import { hookEntry } from '../handoff/door.ts'
import { addressOf, checkHousehold, findPerson, freePort, householdFile, householdWarnings, readHousehold, tightenModes, writeHousehold, type Household, type Person } from '../handoff/household.ts'
import { hookFor, NAME, secretName, slug } from '../handoff/names.ts'
import { MIN_SECRET } from '../handoff/sign.ts'
import { initHome, resolvePaths, updateConfigFile, type Paths } from '../home.ts'
import { cliCommand, type CliContext } from '../registry.ts'

const load = (file: string): Household => {
  try {
    return readHousehold(file)
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e))
  }
}

const configOf = (paths: Paths): Config | undefined => {
  try {
    return existsSync(paths.config) ? loadConfig(paths) : undefined
  } catch {
    return undefined
  }
}

const need = (household: Household, name: string | undefined, file: string): Person => {
  if (!name) misuse('Say who: a name from "household list".')
  return findPerson(household, name) ?? fail(`Nobody called "${name}" is in ${file}. Add them with: ${prog()} household add ${name}`)
}

/**
 * Whether something answers on a person's port, asked without their key. An assistant answers
 * "this needs the key" to a stranger, which is all this wants to know: it reads nothing of theirs.
 */
async function answers(config: Config | undefined, person: Person): Promise<'running' | 'stopped' | 'something else is on the port'> {
  try {
    const response = await fetch(`${addressOf(person, config)}/api/state`, { signal: AbortSignal.timeout(3000), redirect: 'manual' })
    await response.arrayBuffer().catch(() => undefined)
    return response.status === 401 && (response.headers.get('content-type') ?? '').includes('json') ? 'running' : 'something else is on the port'
  } catch {
    return 'stopped'
  }
}

// --- add ------------------------------------------------------------------------------------------------------

async function add(ctx: CliContext, file: string, household: Household) {
  const { args } = ctx
  const given = { home: option(args, 'home'), port: numberOption(args, 'port'), assistant: option(args, 'assistant'), timezone: option(args, 'timezone'), usual: flag(args, 'usual'), url: option(args, 'url'), presets: listOption(args, 'preset') }
  noStrayOptions(args, 'household')
  const name = args[1]?.trim()
  if (!name) misuse(`Usage: ${prog()} household add <name> [--home <folder>] [--port <n>] [--preset <name>]`)
  if (!NAME.test(name)) misuse('A name is up to 40 letters, digits, spaces, dots, dashes or apostrophes, starting with a letter or digit.')
  if (given.port !== undefined && !(Number.isInteger(given.port) && given.port > 0 && given.port < 65536)) misuse('--port is a number from 1 to 65535.')
  const known = findPerson(household, name)
  // "--home" before the command is read by the program itself, and arrives here as the home it resolved.
  const usual = resolvePaths()
  const root = given.home ?? (given.usual ? usual.root : ctx.paths.root !== usual.root ? ctx.paths.root : (known?.home ?? join(homedir(), `.assistant-${slug(name)}`)))
  const paths = resolvePaths(root.startsWith('~/') ? join(homedir(), root.slice(2)) : root)
  const other = household.people.find((p) => p !== known && resolvePaths(p.home).root === paths.root)
  if (other) fail(`${paths.root} is already ${other.name}'s home. Each person needs their own folder: sharing one would put both people's messages and memory in one place.`)

  const taken = household.people.filter((p) => p !== known).map((p) => p.port)
  const fresh = !existsSync(paths.config)
  // Each person's home names its own presets, so each assistant can be a different character.
  // Checked the way that home's settings will load, before the home is made or changed.
  const presets = given.presets ? presetNames(given.presets) : undefined
  if (presets) {
    const found = presetProblems(paths, presets, fresh ? undefined : readObject(paths.config))
    if (found.length) misuse(`Nothing was changed.\n${found.join('\n')}`)
  }
  let port: number
  if (fresh) {
    port = given.port ?? (await freePort(taken))
    if (taken.includes(port)) fail(`Port ${port} is already ${household.people.find((p) => p.port === port)!.name}'s.`)
    initHome(paths, { ...(given.assistant ? { name: given.assistant } : {}), owner: name, ...(given.timezone ? { timezone: given.timezone } : {}), port, ...(presets?.length ? { presets } : {}) })
  } else {
    // A home that exists keeps its name, owner and everything else. Only a port that would collide is changed.
    const config = configOf(paths) ?? fail(`The settings in ${paths.root} do not pass their check. Fix them first: ${prog()} check --home ${paths.root}`)
    port = given.port ?? config.port
    if (taken.includes(port)) {
      if (given.port !== undefined) fail(`Port ${port} is already ${household.people.find((p) => p.port === port)!.name}'s.`)
      port = await freePort(taken)
    }
    if (port !== config.port) {
      const problems = updateConfigFile(paths, (settings) => void (settings.port = port))
      if (problems.length) fail(`The port could not be saved:\n${problems.map((p) => `  ${p}`).join('\n')}`)
    }
    if (presets) {
      const problems = updateConfigFile(paths, (settings) => {
        if (presets.length) settings.presets = presets
        else delete settings.presets
      })
      if (problems.length) fail(`The presets could not be saved:\n${problems.map((p) => `  ${p}`).join('\n')}`)
    }
  }
  // Nobody else on this machine gets to look into the home, the database or the key.
  tightenModes(paths)

  const person: Person = { name: known?.name ?? name, home: paths.root, port, ...(given.url ? { url: given.url } : known?.url ? { url: known.url } : {}) }
  writeHousehold(file, { people: known ? household.people.map((p) => (p === known ? person : p)) : [...household.people, person] })
  const home = ` --home ${paths.root}`
  out(`${fresh ? 'Created a home for' : known ? 'Updated' : 'Added'} ${person.name}.`)
  const inUse = configOf(paths)?.presets ?? []
  out(table([['  Home', paths.root], ['  Port', String(port)], ['  Presets', inUse.join(', ') || 'none (the plain assistant)'], ['  Listed in', file]]))
  if (presets?.length) out(`\n${person.name}'s assistant is built from ${presets.join(', then ')}:\n${changeLines(paths.root, presets).join('\n')}`)
  out(
    [
      '',
      'Next:',
      table([
        [`  ${prog()} setup${home}`, `choose ${person.name}'s model, timezone and the rest`],
        [`  ${prog()} household service install`, 'one background service per person'],
        [`  ${prog()} open${home}`, `the link that signs ${person.name}'s browser in, to this dashboard only`],
        [`  ${prog()} household check`, 'that the homes are apart'],
      ]),
    ].join('\n'),
  )
}

// --- pair -----------------------------------------------------------------------------------------------------

/** The secret a home holds under a name, or undefined. Read to compare and to keep, never to show. */
function stored(paths: Paths, name: string): string | undefined {
  const file = envFile(paths)
  if (!existsSync(file)) return undefined
  try {
    const value = parseEnv(readFileSync(file, 'utf8'))[name]?.trim()
    return value && value.length >= MIN_SECRET ? value : undefined
  } catch {
    return undefined
  }
}

function pair(args: string[], file: string, household: Household) {
  const rotate = flag(args, 'rotate')
  noStrayOptions(args, 'household')
  const [a, b] = [need(household, args[1], file), need(household, args[2], file)]
  if (a === b) misuse('A pair is two different people.')
  const sides = [a, b].map((person) => {
    const paths = resolvePaths(person.home)
    return { person, paths, config: configOf(paths) ?? fail(`${person.name}'s settings in ${paths.root} are missing or do not pass their check. Fix them first.`) }
  })
  const [one, two] = sides as [(typeof sides)[number], (typeof sides)[number]]
  // One secret for this pair and nobody else. A pair that already shares one keeps it unless --rotate says otherwise.
  const held = [stored(one.paths, secretName(two.person.name)), stored(two.paths, secretName(one.person.name))]
  const secret = !rotate && held[0] && held[0] === held[1] ? held[0] : randomBytes(32).toString('base64url')
  for (const [mine, theirs] of [
    [one, two],
    [two, one],
  ] as const) {
    const variable = secretName(theirs.person.name)
    ensureEnvFile(mine.paths)
    setEnv(mine.paths, variable, secret)
    const problems = updateConfigFile(mine.paths, (settings) => {
      const parts = ((settings.settings as Record<string, unknown> | undefined) ??= {}) as Record<string, Record<string, unknown>>
      const handoff = (parts.handoff ??= {})
      handoff.enabled = true
      handoff.me = mine.person.name
      const peers = ((handoff.peers as Record<string, unknown> | undefined) ??= {}) as Record<string, unknown>
      // An entry spelled another way ("dana" for "Dana") is this same person: replace it.
      for (const key of Object.keys(peers)) if (key.toLowerCase() === theirs.person.name.toLowerCase()) delete peers[key]
      peers[theirs.person.name] = { url: addressOf(theirs.person, theirs.config), secretEnv: variable }
      handoff.peers = peers
      // The door their messages come in by: a hook of its own, opened by this pair's secret and nothing else.
      const hooks = (parts.hooks ??= {})
      hooks[hookFor(theirs.person.name)] = hookEntry(variable)
    })
    if (problems.length) fail(`${mine.person.name}'s settings could not be saved:\n${problems.map((p) => `  ${p}`).join('\n')}`)
    tightenModes(mine.paths)
  }
  out(`${one.person.name} and ${two.person.name} can now pass requests to each other.`)
  out(`Each home names the other under settings.handoff.peers and has a hook for the other's messages under settings.hooks. The secret the two share is stored in each home's private/env. It was not shown and is not in the household file.`)
  out(paint.yellow(`Restart both assistants so they read it. Nothing is ever passed on without the sender's yes on a card.`))
}

// --- the command ----------------------------------------------------------------------------------------------

command({
  name: 'household',
  usage: 'household add <name> [--home F] [--port N] [--preset NAME[,NAME]] | list | service <print|install|uninstall|status> [--now] | check [--fix] | pair <a> <b> [--rotate] | remove <name>',
  summary: 'Several people on one machine, each with their own assistant, kept apart',
  group: 'Run it',
  details:
    'One assistant serves one person. For a household, each person gets a home folder of their own: their own database, memory, rules, dashboard key, port and service. Nothing is shared, so nothing has to be kept apart inside one assistant. ' +
    '"add" makes a person\'s home if it is missing (on a free port) and lists them in the household file; "--usual" uses the usual home (~/.assistant) for that person. ' +
    '"add --preset <name>" builds that person\'s assistant from a preset (give it more than once, or with commas, to stack several; "none" for the plain one), so each person can have a different character; on a home that exists it replaces that home\'s list. ' +
    '"list" shows each person\'s presets and who is running, without reading anything else of theirs. "service" runs the service command once per person, each under their own name. ' +
    '"check" looks for anything that would let one person reach another: a shared home, database, port or dashboard key, a home other accounts can open, a handoff peer without a secret; "--fix" closes file modes. ' +
    '"pair" lets two people\'s assistants pass requests to each other, each only with its owner\'s yes. The household file (--file, default ~/.assistant-household.json) holds names, folders, ports and addresses, never a key.',
  examples: ['household add Dana', 'household add Dana --preset chief-of-staff', 'household add Robin --preset coach,short-answers', 'household add Sam --usual', 'household add Kim --home ~/kim-assistant --port 7460', 'household list', 'household service install --now', 'household check', 'household check --fix', 'household pair Dana Sam', 'household remove Kim'],
  async run(ctx) {
    const { args } = ctx
    const asJson = flag(args, 'json')
    const file = householdFile(option(args, 'file'))
    const household = load(file)
    const [verb = 'list'] = args

    if (verb === 'add') return add(ctx, file, household)
    if (verb === 'pair') return pair(args, file, household)

    if (verb === 'remove') {
      noStrayOptions(args, 'household')
      const person = need(household, args[1], file)
      writeHousehold(file, { people: household.people.filter((p) => p !== person) })
      return out(`${person.name} is off the list. Their home ${person.home} was left alone.`)
    }

    if (verb === 'list') {
      noStrayOptions(args, 'household')
      const people = await Promise.all(
        household.people.map(async (person) => {
          const config = configOf(resolvePaths(person.home))
          return { name: person.name, home: person.home, port: config?.port ?? person.port, presets: config?.presets ?? [], state: !existsSync(person.home) ? ('no home folder' as const) : await answers(config, person) }
        }),
      )
      if (asJson) return json({ file, people })
      if (!people.length) return out(`Nobody is listed in ${file} yet. Add someone with: ${prog()} household add <name>`)
      out(table([['Name', 'Home', 'Port', 'Presets', ''], ...people.map((p) => [p.name, p.home, String(p.port), p.presets.join(', ') || 'none', p.state])]))
      return out(paint.dim(`\nEach person signs in to their own dashboard with their own link: ${prog()} open --home <their home>\nTo give someone another character: ${prog()} household add <name> --preset <preset>`))
    }

    if (verb === 'check') {
      const fix = flag(args, 'fix')
      noStrayOptions(args, 'household')
      const closed = fix ? household.people.flatMap((person) => (existsSync(person.home) ? tightenModes(resolvePaths(person.home)) : [])) : []
      const found = checkHousehold(household)
      // Warnings say what the layout cannot protect. They are printed, and they do not change the exit code.
      const warnings = householdWarnings(household)
      if (asJson) {
        json({ file, people: household.people.map((p) => p.name), closed, problems: found, warnings })
        if (found.length) fail('')
        return
      }
      for (const path of closed) out(`Closed to other accounts: ${path}`)
      if (!household.people.length) return out(`Nobody is listed in ${file} yet.`)
      const warn = () => warnings.length && out(`\nGood to know:\n${warnings.map((line) => `- ${line}`).join('\n')}`)
      if (!found.length) {
        out(`${household.people.length === 1 ? 'One home' : `${household.people.length} homes`} checked: each has its own folder, database, port and dashboard key, closed to other accounts on this machine.`)
        warn()
        return
      }
      out(found.map((line) => `- ${line}`).join('\n'))
      warn()
      fail(`\n${found.length} thing${found.length === 1 ? '' : 's'} to fix.${found.some((line) => line.includes('has mode')) ? ` File modes: ${prog()} household check --fix` : ''}`)
    }

    if (verb === 'service') {
      const service = cliCommand('service')
      if (!service) fail('The service command is not loaded (its part is named in parts.without).')
      const rest = args.slice(1)
      if (option([...rest], 'name') !== undefined) misuse('household service names each service after its person. Leave --name out.')
      if (!household.people.length) return out(`Nobody is listed in ${file} yet.`)
      for (const person of household.people) {
        out(paint.bold(`# ${person.name} (${person.home})`))
        // The same code that makes a single assistant's service, told apart by the person's name.
        await service.run({ ...ctx, paths: resolvePaths(person.home), args: [...(rest.length ? rest : ['status']), '--name', slug(person.name)] })
        out()
      }
      return
    }

    misuse(`"household ${verb}" is not something household does. Try: add, list, service, check, pair, remove.`)
  },
})
