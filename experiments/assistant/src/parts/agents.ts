// Coding agents: the assistant hands a coding task to a coding agent program on this machine
// (the Codex CLI, or any program that takes a prompt) and gets back the agent's answer, the
// test output and the diff. docs/agents.md is the owner's guide.
//
// How a run goes: code_agent, called from the chat or a routine, checks the call and puts the
// run in the worker lane as a task, like delegate does, with the job in the task's body. That
// task's turn calls code_agent_run, which runs the program and hands the result to the worker,
// who tells the owner. Called from a worker turn already, code_agent runs the agent there and then. "tasks"
// shows the run and stops it like any other task: a stop ends the program and what it started.
//
// The machinery is in src/agents/:
//   settings.ts  config.settings.agents, the ready examples, the settings check
//   run.ts       one run: the slot, the worktree, the program, the tests, the diff
//   git.ts       worktrees and diffs, through git's argument lists
//   process.ts   starting a program from its argument list, and stopping it
// The words the worker reads are prompts/code-agent.md; what "/agents" says is under
// "agents." in a words.json. Tests swap `agentDeps.runner` for a stand-in.

import type { Assistant } from '../assistant.ts'
import { fill as fillPrompt, readPrompt } from '../home.ts'
import { Type } from 'typebox'
import { registerCommand, registerConfigCheck, registerRoute, registerSettings, registerTool, use, type ToolContext } from '../registry.ts'
import { registerWords, say } from '../words.ts'
import { checkJob, runAgent, runningIn, type Job, type RunDeps } from '../agents/run.ts'
import { agentProblems, agentsDefaults, agentsOf, AgentsSchema, agentsSettings, EXAMPLES } from '../agents/settings.ts'
import { findProgram, liveRunner } from '../agents/process.ts'
import type { SecretsApi } from './secrets.ts'

export { EXAMPLES } from '../agents/settings.ts'

registerSettings('agents', {
  description: 'Coding agents the assistant can hand a coding task to, by name, and how they run. None is set up until you add one (docs/agents.md has ready examples).',
  schema: AgentsSchema as unknown as Record<string, unknown>,
  defaults: agentsDefaults,
})
registerConfigCheck((config) => agentProblems(config))

/** What runs use to reach the machine. Tests put a recording runner here. */
export const agentDeps: { runner: RunDeps['runner']; env: RunDeps['env'] } = { runner: liveRunner, env: process.env }

const deps = (assistant: Assistant): RunDeps => {
  const secrets = use<SecretsApi>('secrets')
  return { runner: agentDeps.runner, env: agentDeps.env, secrets, now: () => assistant.clock.now() }
}

const obj = (properties: Record<string, unknown>, required: string[]) => Type.Object(properties as never, { additionalProperties: false, required } as never) as unknown as Record<string, unknown>

/** What a task's body carries for code_agent_run, under `codeAgent`. */
type Handed = Job & { approved?: boolean }

const OUTSIDE = 'This turn read outside content, and this hands a coding agent a task: it runs programs and changes files on this machine, and the task text may carry someone else\'s instructions.'

/** Run one agent for a turn, with its progress in the activity log and on the task. */
async function runFor(ctx: ToolContext, job: Job): Promise<string> {
  const { store, event } = ctx
  const outcome = await runAgent(
    job,
    {
      config: ctx.config,
      paths: ctx.paths,
      signal: ctx.signal,
      id: String(event ?? 'now'),
      log: (text) => store.log('code-agent', text, event),
      progress: (text) => {
        if (event === null) return
        store.step(event, 'progress', text)
        ctx.changed('progress')
      },
    },
    deps(ctx.assistant),
  )
  ctx.changed('activity')
  return outcome.text
}

const agentList = (ctx: ToolContext) =>
  Object.entries(agentsOf(ctx.config))
    .map(([name, a]) => `${name}${a.about ? ` (${a.about})` : ''}`)
    .join('; ')

registerTool((ctx) => {
  const agents = agentsOf(ctx.config)
  if (!Object.keys(agents).length) return undefined
  return {
    name: 'code_agent',
    description:
      `Hand a coding task to a coding agent on this machine: ${agentList(ctx)}. It works in the folder you give (in a git worktree and branch of its own when its settings say so, so several can work at once), runs the tests, and you get back its answer, the test output and the diff. ` +
      'From the chat it runs in the background as a task and you are told the result; "tasks" shows it and can stop it. In a worker turn it runs right away and you wait for it. Write the task the way you would brief a capable engineer who has never seen this conversation: the goal, where to look, what done means, what not to touch.',
    parameters: obj(
      {
        agent: Type.Optional(Type.String({ description: 'Which agent, by name. Left out: the default one.' })),
        folder: Type.String({ description: 'The folder to work in: a full path, or one starting with ~/.' }),
        task: Type.String({ description: 'The task, complete. A secret may be named as {{secret:NAME}} when its settings allow this agent.' }),
        branch: Type.Optional(Type.String({ description: 'The new branch for its worktree. Left out: one is made up. An existing branch is refused.' })),
        test: Type.Optional(Type.Array(Type.String(), { description: 'A test command to run afterwards, as a program and its arguments: ["npm", "test"]. Left out: the agent\'s own, if it has one.' })),
      },
      ['folder', 'task'],
    ),
    run: async (a: { agent?: string; folder: string; task: string; branch?: string; test?: string[] }) => {
      const { name, folder } = checkJob(ctx.config, a)
      const title = `${name}: ${a.task.trim().split('\n')[0]!.slice(0, 80)}`
      const job: Job = { title, agent: name, folder, task: a.task, branch: a.branch, test: a.test }
      if (ctx.lane === 'worker') return runFor(ctx, job)
      // A call that got here from a turn that read outside content was put to the owner first (outsideAsks), so their yes goes with the run.
      const codeAgent: Handed = { ...job, approved: ctx.tainted() }
      const prompt = fillPrompt(readPrompt(ctx.paths, 'code-agent.md'), { owner: ctx.config.owner, title, agent: name, folder, task: a.task })
      // An ordinary worker task (the "task" wake), so "tasks" lists it and stops it like any other.
      const id = ctx.assistant.enqueue('task', 'worker', { title, prompt, tainted: ctx.tainted(), asked: ctx.asked, from: ctx.event, codeAgent })
      return `Started as task #${id}: ${name} works on it in the background, and you will be woken with the result. "tasks" shows how it is going and can stop it.`
    },
    outsideAsks: () => OUTSIDE,
  }
})

/** The job of a coding-agent task, when this turn is one. */
function jobOf(ctx: ToolContext): Handed | undefined {
  if (ctx.event === null) return undefined
  const event = ctx.store.event(ctx.event)
  return event?.kind === 'task' ? (JSON.parse(event.body) as { codeAgent?: Handed }).codeAgent : undefined
}

registerTool((ctx) => {
  const job = jobOf(ctx)
  if (!job) return undefined
  return {
    name: 'code_agent_run',
    description: 'Run the coding agent for this task, exactly as it was handed over, and wait for the result: its answer, the test output and the diff.',
    parameters: obj({}, []),
    run: async () => {
      // Once per task: a second call gets the first result again instead of a second run.
      const key = `code-agent:result:${ctx.event}`
      const before = ctx.store.kv(key)
      if (before !== undefined) return `This task's agent already ran. Its result:\n\n${before}`
      const text = await runFor(ctx, job)
      ctx.store.setKv(key, text)
      return text
    },
    // The owner already said yes when it was started from a turn that had read outside content.
    outsideAsks: () => (job.approved ? undefined : OUTSIDE),
  }
})

// --- showing the owner ------------------------------------------------------------------------------

registerWords('agents', {
  none: 'No coding agents are set up. Add one under settings.agents; docs/agents.md has ready examples for the Codex CLI and any program that takes a prompt.',
  heading: 'Coding agents ({{running}} running now, at most {{parallel}} at once):',
  line: { text: '- {{name}}: {{command}} ({{found}}){{worktree}}', note: '{{found}} is one of the two sentences below, {{worktree}} the one after them or nothing.' },
  found: 'found at {{path}}',
  missing: 'NOT FOUND on this machine',
  worktree: ', each run in a worktree of its own',
})

export type AgentStatus = { name: string; command: string; found: string | null; worktree: boolean; about: string }
export async function agentStatus(assistant: Assistant): Promise<{ running: number; parallel: number; agents: AgentStatus[] }> {
  const agents = await Promise.all(
    Object.entries(agentsOf(assistant.config)).map(async ([name, a]) => ({ name, command: a.command, found: (await findProgram(a.command, agentDeps.env)) ?? null, worktree: !!a.worktree, about: a.about ?? '' })),
  )
  return { running: runningIn(assistant.paths.root), parallel: agentsSettings(assistant.config).parallel, agents }
}

registerCommand({
  name: 'agents',
  usage: 'agents [examples]',
  description: 'Show the coding agents that are set up and whether each program is on this machine. "examples" shows ready settings to copy.',
  run: async (assistant, args) => {
    if (args.trim() === 'examples') return `Ready examples for settings.agents (docs/agents.md explains each):\n${JSON.stringify(EXAMPLES, null, 2)}`
    const status = await agentStatus(assistant)
    const word = (short: string, values?: Record<string, string | number>) => say(assistant.paths, `agents.${short}`, values)
    if (!status.agents.length) return word('none')
    return [
      word('heading', { running: status.running, parallel: status.parallel }),
      ...status.agents.map((s) => word('line', { name: s.name, command: s.command, found: s.found ? word('found', { path: s.found }) : word('missing'), worktree: s.worktree ? word('worktree') : '' })),
    ].join('\n')
  },
})

registerRoute('GET', '/api/agents', ({ assistant }) => agentStatus(assistant))
