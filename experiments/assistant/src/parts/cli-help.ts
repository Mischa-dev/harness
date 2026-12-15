// "help" and "version". help lists every registered command under the heading its `group`
// names, one line each; "help <command>" shows that command's usage, details and examples.
//
// A command gets into the right group by setting `group` when it registers (see CliCommand
// in src/registry.ts). The order of the groups is the list below; a group not listed here is
// shown after them, and a command without a group under "More".

import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { flag } from '../cli/args.ts'
import { command, EXIT, fail, io, json, out, paint, prog, table } from '../cli/io.ts'
import { cliCommand, cliList, type CliCommand } from '../registry.ts'

const GROUPS = ['Set up', 'Run it', 'Talk to it', 'See what it is doing', 'Settings and rules', 'Keep it safe', 'More']

const EVERYWHERE = [
  ['--home <folder>', 'Use this home folder instead of ~/.assistant. ASSISTANT_HOME does the same.'],
  ['--json', 'Print JSON instead of text, for scripts. The commands that talk to the running assistant have it, and so do config, rules, service, keys, backup and version.'],
  ['--no-color', 'Plain text, no colours. NO_COLOR=1 does the same.'],
]

/** Names within two typing mistakes of what was typed, closest first. */
function near(typed: string, names: string[]): string[] {
  const distance = (a: string, b: string) => {
    const row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
      let diagonal = row[0]!
      row[0] = i
      for (let j = 1; j <= b.length; j++) {
        const above = row[j]!
        row[j] = Math.min(above + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
        diagonal = above
      }
    }
    return row[b.length]!
  }
  return names.map((name) => ({ name, d: name.startsWith(typed) ? 0 : distance(typed, name) })).filter((n) => n.d <= 2).sort((a, b) => a.d - b.d).map((n) => n.name)
}

function overview(commands: CliCommand[]): string {
  const groups = [...new Set([...GROUPS.slice(0, -1), ...commands.map((c) => c.group ?? 'More'), 'More'])]
  const width = Math.max(...commands.map((c) => c.name.length))
  const blocks = groups
    .map((group) => ({ group, list: commands.filter((c) => (c.group ?? 'More') === group) }))
    .filter((g) => g.list.length)
    .map((g) => `${paint.bold(g.group)}\n${g.list.map((c) => `  ${c.name.padEnd(width)}  ${c.summary}`).join('\n')}`)
  return [
    `Usage: ${prog()} <command> [options]`,
    ...blocks,
    `${paint.bold('For every command')}\n${table(EVERYWHERE.map(([name, text]) => [`  ${name}`, text!]))}`,
    `More about one command, with examples: ${prog()} help <command>\nExit codes: 0 fine, 1 it failed, 2 the command was typed wrong, 3 the assistant is not running.`,
  ].join('\n\n')
}

function detail(c: CliCommand): string {
  // A usage line lists its forms with " | " between them: one per line reads better.
  const forms = c.usage.split(/\s+\|\s+(?=\w)/).map((form) => (form.startsWith(c.name) ? form : `${c.name} ${form}`))
  return [
    c.summary + '.',
    `${paint.bold('Usage')}\n${forms.map((form) => `  ${prog()} ${form}`).join('\n')}`,
    ...(c.details ? [c.details] : []),
    ...(c.examples?.length ? [`${paint.bold('Examples')}\n${c.examples.map((example) => `  ${prog()} ${example}`).join('\n')}`] : []),
  ].join('\n\n')
}

command({
  name: 'help',
  usage: 'help [command]',
  summary: 'List the commands, or explain one with examples',
  group: 'More',
  examples: ['help', 'help config', 'help rules'],
  run({ args }) {
    const asJson = flag(args, 'json')
    const commands = cliList()
    const name = args[0]
    if (!name) {
      if (asJson) return json(commands.map((c) => ({ name: c.name, group: c.group ?? 'More', usage: c.usage, summary: c.summary, examples: c.examples ?? [] })))
      return out(overview(commands))
    }
    const found = cliCommand(name)
    if (!found) {
      const close = near(name, commands.map((c) => c.name))
      fail(`There is no command called "${name}".${close.length ? ` Did you mean ${close.slice(0, 3).join(' or ')}?` : ''} "${prog()} help" lists them all.`, EXIT.usage)
    }
    if (asJson) return json({ name: found.name, group: found.group ?? 'More', usage: found.usage, summary: found.summary, details: found.details ?? '', examples: found.examples ?? [] })
    out(detail(found))
  },
})

const checkout = fileURLToPath(new URL('../../', import.meta.url))
const packageAt = (path: string): { version?: string; engines?: { node?: string } } => {
  try {
    return JSON.parse(readFileSync(`${checkout}${path}`, 'utf8')) as { version?: string }
  } catch {
    return {}
  }
}

command({
  name: 'version',
  usage: 'version',
  summary: 'The versions of the assistant, Node and Pi, and where the home is',
  group: 'More',
  examples: ['version', 'version --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const own = packageAt('package.json')
    // The checkout's commit says more than a number that is rarely bumped. Reading it changes nothing.
    const git = await io().run('git', ['-C', checkout, 'rev-parse', '--short', 'HEAD'])
    const commit = git.code === 0 ? git.stdout.trim() : undefined
    const pi = Object.fromEntries(['pi-coding-agent', 'pi-ai'].map((name) => [name, packageAt(`node_modules/@earendil-works/${name}/package.json`).version ?? 'not installed']))
    const info = {
      assistant: own.version ?? packageAt('share/agentos/harness.json').version ?? 'unnumbered',
      commit: commit ?? null,
      node: process.versions.node,
      nodeNeeded: own.engines?.node ?? null,
      pi,
      checkout: checkout.replace(/\/$/, ''),
      home: paths.root,
      homeExists: existsSync(paths.config),
    }
    if (asJson) return json(info)
    out(
      table([
        ['Assistant', `${info.assistant}${commit ? ` (commit ${commit})` : ''}`],
        ['Node', `${info.node}${info.nodeNeeded ? ` (needs ${info.nodeNeeded})` : ''}`],
        ['Pi', Object.entries(pi).map(([name, version]) => `${name} ${version}`).join(', ')],
        ['Code', info.checkout],
        ['Home', `${info.home}${info.homeExists ? '' : ` (not set up yet: ${prog()} setup)`}`],
      ]),
    )
  },
})
