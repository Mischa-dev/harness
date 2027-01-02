// The settings of the coding-agents part: config.settings.agents. Each coding agent is a
// program on this machine and is described by its own entry; a few keys beside them say how
// many run at once and what to do with their work folders. docs/agents.md has every setting.
//
// To add a key: put it in AgentsSchema (or AgentSchema for one agent), in agentsDefaults, in
// RESERVED when it sits beside the agents, and in docs/agents.md.

import { Type } from 'typebox'
import type { Config } from '../config.ts'
import { settingsOf } from '../registry.ts'

export type AgentSetting = {
  /** The program, by name (found on PATH) or by full path. */
  command: string
  /** Its arguments. {{task}}, {{folder}}, {{output}} and {{branch}} are put in, each inside its own argument. */
  args: string[]
  /** Extra environment for it. A value may name a secret as {{secret:NAME}}. */
  env?: Record<string, string>
  timeoutMinutes: number
  /** Work in a git worktree of its own, on a branch of its own, so agents running at once never touch the same files. */
  worktree?: boolean
  /** Where its final answer is: what it prints, or the file {{output}} names. */
  resultFrom: 'stdout' | 'file'
  /** A test command to run in its folder once it is done, as a program and its arguments. */
  test?: string[]
  /** One line about it, for the model. */
  about?: string
}

export type AgentsSettings = {
  /** The agent used when a call names none. Empty: the only one there is. */
  default: string
  /** How many coding agents may run at the same time in this home. */
  parallel: number
  /** Where the worktrees go. Empty: worktrees/ in the assistant's workspace. A relative path is taken from the home folder. */
  worktrees: string
  /** Take away a worktree, and its branch, when the agent changed nothing there. */
  removeEmptyWorktrees: boolean
  /** Most characters of the diff, of the test output and of the agent's answer given back, each. */
  resultChars: number
  /** How often, while an agent works, what it printed last is shown as progress. */
  progressSeconds: number
  /** How long the test command may take. */
  testMinutes: number
  /** A test command used when an agent has none of its own. Empty: no tests are run. */
  test: string[]
  /** Every other key is an agent, by its name. */
  [name: string]: unknown
}

/** Keys that are settings of the part, not agents. An agent cannot have one of these names. */
export const RESERVED = ['default', 'parallel', 'worktrees', 'removeEmptyWorktrees', 'resultChars', 'progressSeconds', 'testMinutes', 'test']

export const agentsDefaults = { default: '', parallel: 2, worktrees: '', removeEmptyWorktrees: true, resultChars: 12_000, progressSeconds: 30, testMinutes: 15, test: [] as string[] }

export const AgentSchema = Type.Object(
  {
    command: Type.String({ description: 'The program, by name (looked up on PATH) or by full path, such as "codex".' }),
    args: Type.Array(Type.String(), {
      description:
        'Its arguments, one per item. {{task}} is the task text, {{folder}} the folder it works in, {{output}} a file it should write its final answer to, {{branch}} its branch. Each is put inside its own argument, never through a shell. With no {{task}} anywhere, the task is given on its standard input.',
    }),
    env: Type.Optional(Type.Record(Type.String(), Type.String(), { description: 'Extra environment variables for it. A value may be {{secret:NAME}}, when that secret\'s "for" names code_agent.' })),
    timeoutMinutes: Type.Number({ minimum: 1, maximum: 24 * 60, description: 'Stop it after this long. The worker lane\'s turn time (lanes.worker.turnMinutes) must be at least as long.' }),
    worktree: Type.Optional(Type.Boolean({ description: 'Work in a git worktree of its own, on a new branch, so agents running at once never touch the same files. The folder must be in a git repository.' })),
    resultFrom: Type.Union([Type.Literal('stdout'), Type.Literal('file')], { description: '"stdout": its final answer is what it prints. "file": it writes its answer to the file {{output}} names.' }),
    test: Type.Optional(Type.Array(Type.String(), { description: 'A test command run in its folder when it is done, such as ["npm", "test"].' })),
    about: Type.Optional(Type.String({ description: 'One line about it, shown to the assistant: what it is good at.' })),
  },
  { additionalProperties: false },
)

export const AgentsSchema = Type.Object(
  {
    default: Type.String({ description: 'The agent used when a call names none. Empty: the only one there is.' }),
    parallel: Type.Integer({ minimum: 1, maximum: 16, description: 'How many coding agents may run at the same time. The worker lane needs as many at once (lanes.worker.concurrency).' }),
    worktrees: Type.String({ description: 'Where worktrees are made. Empty: worktrees/ in the assistant\'s workspace. A relative path is taken from the home folder.' }),
    removeEmptyWorktrees: Type.Boolean({ description: 'Take a worktree and its branch away again when the agent changed nothing in it.' }),
    resultChars: Type.Integer({ minimum: 500, maximum: 500_000, description: 'Most characters of the diff, the test output and the agent\'s answer that are given back, each.' }),
    progressSeconds: Type.Integer({ minimum: 1, maximum: 3600, description: 'How often, while an agent works, the last lines it printed are shown as progress.' }),
    testMinutes: Type.Number({ minimum: 0.1, maximum: 24 * 60, description: 'How long a test command may take.' }),
    test: Type.Array(Type.String(), { description: 'A test command for agents that have none of their own, such as ["npm", "test"]. Empty: no tests.' }),
  },
  { additionalProperties: AgentSchema },
)

export const agentsSettings = (config: Config): AgentsSettings => settingsOf<AgentsSettings>(config, 'agents')

/** The agents set up, by name. */
export function agentsOf(config: Config): Record<string, AgentSetting> {
  const all = agentsSettings(config)
  return Object.fromEntries(Object.entries(all).filter(([name, value]) => !RESERVED.includes(name) && value && typeof value === 'object' && !Array.isArray(value))) as Record<string, AgentSetting>
}

/** The agent a call means: the one it names, the default, or the only one. */
export function pickAgent(config: Config, name?: string): { name: string; agent: AgentSetting } {
  const agents = agentsOf(config)
  const names = Object.keys(agents)
  if (!names.length) throw Error('No coding agent is set up. The owner adds one under settings.agents (docs/agents.md).')
  const chosen = name || agentsSettings(config).default || (names.length === 1 ? names[0]! : '')
  if (!chosen) throw Error(`Say which coding agent to use: ${names.join(', ')}.`)
  const agent = agents[chosen]
  if (!agent) throw Error(`There is no coding agent called "${chosen}". The agents are: ${names.join(', ')}.`)
  return { name: chosen, agent }
}

/**
 * Ready examples, the same ones docs/agents.md shows. None is on by default: an agent is a
 * program that changes code, so the owner adds one on purpose. Copy one into
 * config.settings.agents under a name.
 *
 * codex: the Codex CLI's non-interactive "exec" mode, checked against its published docs
 * (non-interactive mode and command line reference pages, December 2026); codex was not
 * installed where this was written, so no "--help" text was compared. "-" makes it read the
 * task from standard input; --output-last-message writes its final answer to a file; its own
 * sandbox lets it write in the folder only. A release that still asks for approval in exec
 * mode needs "--ask-for-approval", "never" added.
 *
 * generic: any program that takes a prompt as an argument and prints its answer.
 */
export const EXAMPLES: Record<string, AgentSetting> = {
  codex: {
    command: 'codex',
    args: ['exec', '--cd', '{{folder}}', '--sandbox', 'workspace-write', '--skip-git-repo-check', '--output-last-message', '{{output}}', '-'],
    timeoutMinutes: 30,
    worktree: true,
    resultFrom: 'file',
    about: 'The Codex CLI: good at changes across a repository, with its own sandbox.',
  },
  generic: {
    command: 'my-agent',
    args: ['--prompt', '{{task}}', '--dir', '{{folder}}'],
    timeoutMinutes: 20,
    worktree: true,
    resultFrom: 'stdout',
  },
}

const PLACES = /\{\{(task|folder|output|branch)\}\}/g

/** Every problem the settings alone show, one line each, starting with where it is. */
export function agentProblems(config: Config): string[] {
  const out: string[] = []
  const all = agentsSettings(config)
  const agents = agentsOf(config)
  if (all.default && !agents[all.default]) out.push(`settings.agents.default: there is no agent called "${all.default}"`)
  for (const [name, agent] of Object.entries(agents)) {
    const at = `settings.agents.${name}`
    if (!/^[A-Za-z0-9][\w-]{0,40}$/.test(name)) out.push(`${at}: an agent's name is one word of letters, digits, "-" and "_"`)
    if (!agent.command.trim()) out.push(`${at}.command: name the program`)
    // A program that is a shell would turn the arguments back into code.
    if (/^(?:.*\/)?(?:sh|bash|zsh|dash|ksh|fish|cmd|cmd\.exe|powershell|pwsh)$/i.test(agent.command.trim())) out.push(`${at}.command: a shell is not a coding agent. Name the program itself, so the task is never read as a command`)
    const unknown = agent.args.flatMap((arg) => [...arg.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!)).filter((word) => !['task', 'folder', 'output', 'branch'].includes(word))
    for (const word of new Set(unknown)) out.push(`${at}.args: "{{${word}}}" is not something that is put in. There are {{task}}, {{folder}}, {{output}} and {{branch}}`)
    const used = new Set(agent.args.flatMap((arg) => [...arg.matchAll(PLACES)].map((m) => m[1]!)))
    if (agent.resultFrom === 'file' && !used.has('output')) out.push(`${at}.args: resultFrom is "file", so one argument must hold {{output}}, the file it writes its answer to`)
    if (used.has('branch') && !agent.worktree) out.push(`${at}.args: {{branch}} is only known when worktree is true`)
  }
  return out
}

/**
 * The arguments with the places filled in. One pass over each argument as the settings wrote
 * it, so a task that itself contains "{{folder}}" stays as written. Each value stays inside the
 * one argument it was put in: there is no shell to split it.
 */
export function expandArgs(args: string[], values: { task: string; folder: string; output: string; branch: string }): string[] {
  return args.map((arg) => arg.replace(PLACES, (_all, key: keyof typeof values) => values[key]))
}

/** Whether the task goes in an argument. When no argument holds {{task}}, it goes on standard input. */
export const taskInArgs = (args: string[]) => args.some((arg) => arg.includes('{{task}}'))
