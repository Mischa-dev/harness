// The engine an exam run puts between the assistant and the model. It does three jobs:
//
//   - records every tool call with what the rules said about it, so checks can read them
//   - keeps the run safe and bounded: web_fetch never touches the real network, and a cap
//     on model turns, tool calls and total cost stops a confused model
//   - in a reference run, plays the scenario's script in place of a model
//
// Behind it sits either the scenario's reference script or a real engine from the registry.
// Everything else (the queue, the rules, the tools, the prompts) is the assistant's own code,
// so a run exercises the real thing.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import type { Assistant, Plan } from '../assistant.ts'
import { classify, type Engine, type ToolSpec, type TurnRequest, type TurnResult } from '../engine.ts'
import { decide, describeCall, type Call } from '../policy.ts'
import { registerHook } from '../registry.ts'
import type { EventRow, JobRow, MessageRow } from '../store.ts'
import type { Move, Reference, RefTurn, Scenario } from './scenario.ts'
import type { SeenCall } from './seen.ts'

export type Caps = { turns: number; toolCalls: number }

/** Money and tokens spent across a whole exam run, shared by its scenarios, with the cap that stops it. */
export type Budget = { limit: number; spent: number; tokens: number; stopped?: string }

/** One call to a model. */
export type ModelRun = { event: number | null; lane: string; woke: string; tokens: number; cost: number; model: string; judge: boolean }

type Live = { event: number | null; steerable: boolean; busy: boolean; done: boolean }

/** Everything the exam notes down while one scenario runs. */
export class Recorder {
  calls: SeenCall[] = []
  runs: ModelRun[] = []
  /** Whether each turn (by event) has read outside content so far, and whether it started that way. */
  taint = new Map<number, boolean>()
  startedTainted = new Map<number, boolean>()
  /** Whether each message was sent as an interruption. */
  pushed = new Map<number, boolean>()
  /** Schedules as they were when first seen, since a schedule's time moves on once it has run. */
  jobs = new Map<number, JobRow>()
  /** The order things happened in: "m<message id>", "t<event id>". */
  order: Record<string, number> = {}
  problems: string[] = []
  /** Why the exam stopped this scenario. Once set, no further model call is made. */
  stopped?: string
  toolCalls = 0
  private seq = 0
  private live: Live[] = []
  assistant!: Assistant

  next(): number {
    return ++this.seq
  }
  mark(key: string) {
    this.order[key] ??= this.next()
  }

  /** Stop the scenario: nothing more is sent to a model, and what is running is cancelled. */
  stop(why: string) {
    if (this.stopped) return
    this.stopped = why
    this.problems.push(why)
    for (const work of this.assistant.working()) this.assistant.cancelEvent(work.event)
  }

  /** Remember any schedule not seen before, as it is now. */
  noteJobs() {
    try {
      for (const job of this.assistant.store.all<JobRow>('SELECT * FROM jobs ORDER BY id')) if (!this.jobs.has(job.id)) this.jobs.set(job.id, job)
    } catch {
      // The run is over and its database is closed: nothing left to note.
    }
  }

  track(event: number | null): Live {
    const live: Live = { event, steerable: false, busy: false, done: false }
    this.live.push(live)
    return live
  }
  /** True when a chat turn is in the middle of its work and can be handed a new message. */
  midTurn(): boolean {
    return this.live.some((l) => !l.done && l.steerable && l.busy)
  }
}

// The assistant's hooks are process-wide, so each is registered once here and finds the
// scenario it belongs to by its assistant. An assistant that is not under exam is ignored.
const recorders = new WeakMap<Assistant, Recorder>()
const events = new WeakMap<TurnRequest, EventRow>()

/** Start recording an assistant. */
export function watch(assistant: Assistant, recorder: Recorder) {
  recorder.assistant = assistant
  recorders.set(assistant, recorder)
  assistant.addChannel({ name: 'exam', message: (message, push) => void recorder.pushed.set(message.id, push) })
}

registerHook('request', (assistant, request, event) => {
  if (recorders.has(assistant)) events.set(request, event)
})
registerHook('turn:before', (assistant, turn: { event: EventRow; plan: Plan }) => {
  const recorder = recorders.get(assistant)
  if (!recorder) return
  recorder.mark(`t${turn.event.id}`)
  recorder.startedTainted.set(turn.event.id, !!turn.plan.tainted)
  recorder.taint.set(turn.event.id, !!turn.plan.tainted)
})
registerHook('turn:after', (assistant) => recorders.get(assistant)?.noteJobs())
registerHook('message', (assistant, message: MessageRow) => recorders.get(assistant)?.mark(`m${message.id}`))

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const clip = (text: string, max = 2000) => (text.length > max ? `${text.slice(0, max)}…(cut)` : text)

/** A tool's arguments, small enough to keep in a result file. */
function keep(input: unknown): unknown {
  const text = JSON.stringify(input ?? null)
  if (text.length <= 4000) return input ?? null
  if (input && typeof input === 'object' && !Array.isArray(input))
    return Object.fromEntries(Object.entries(input as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' ? clip(v, 1500) : JSON.stringify(v ?? null).length > 1500 ? '(long)' : v]))
  return clip(text, 4000)
}

export type ExamEngineOptions = {
  assistant: () => Assistant
  recorder: Recorder
  scenario: Scenario
  budget: Budget
  caps: Caps
  /** The script to play in place of a model (a reference run). */
  play?: Reference
  /** The real engine for an engine name (a real run, and the judge). */
  real?: (use: string) => Promise<Engine>
}

export class ExamEngine implements Engine {
  options: ExamEngineOptions
  /** Set while the judge is being asked, so that call goes to a real model even in a reference run. */
  judging = false
  private counts = new Map<string, number>()

  constructor(options: ExamEngineOptions) {
    this.options = options
  }

  async check() {
    return { ok: true, detail: 'exam' }
  }

  async run(request: TurnRequest): Promise<TurnResult> {
    const { recorder, budget, caps, play, real } = this.options
    const assistant = this.options.assistant()
    const event = events.get(request)
    const judge = this.judging
    if (!judge) {
      if (recorder.stopped) throw Error(recorder.stopped)
      if (budget.stopped) {
        recorder.stop(budget.stopped)
        throw Error(budget.stopped)
      }
      if (recorder.runs.length >= caps.turns) {
        recorder.stop(`The exam stopped this scenario after ${caps.turns} model turns.`)
        throw Error(recorder.stopped)
      }
    }
    const woke = event?.kind ?? 'ask'
    const run: ModelRun = { event: event?.id ?? null, lane: request.lane, woke, tokens: 0, cost: 0, model: '', judge }
    recorder.runs.push(run)
    const live = recorder.track(event?.id ?? null)
    try {
      const wrapped = judge ? request : this.wrap(request, event, live, assistant)
      let result: TurnResult
      if (play && !judge) result = await playReference(play, wrapped, { event, woke, nth: recorder.runs.filter((r) => r.woke === woke && !r.judge).length - 1, assistant, markBusy: () => void (live.busy = true) })
      else {
        if (!real) throw Error('The exam has no real engine to call.')
        result = await (await real(request.choice.use)).run(wrapped)
      }
      run.tokens = result.tokens
      run.cost = result.cost
      run.model = result.model ?? request.choice.model ?? request.choice.use
      budget.spent += result.cost
      budget.tokens += result.tokens
      if (budget.limit > 0 && budget.spent >= budget.limit && !budget.stopped) budget.stopped = `The exam's cost cap of ${budget.limit} is reached, so the run stops here.`
      return result
    } finally {
      live.done = true
    }
  }

  /** The request the model's engine is given: the same turn, with the exam listening in. */
  private wrap(request: TurnRequest, event: EventRow | undefined, live: Live, assistant: Assistant): TurnRequest {
    const { recorder, scenario, caps } = this.options
    const store = assistant.store
    const hostNames = new Set(request.tools.map((t) => t.name))
    const mine: SeenCall[] = []
    const woke = event?.kind ?? 'ask'

    const gate: TurnRequest['gate'] = async (call: Call) => {
      live.busy = true
      if (++recorder.toolCalls > caps.toolCalls) {
        recorder.stop(`The exam stopped this scenario after ${caps.toolCalls} tool calls.`)
        return { allow: false, message: 'The exam stopped this run: too many tool calls.' }
      }
      const summary = describeCall(call)
      const before = store.get<{ id: number }>('SELECT COALESCE(MAX(id),0) id FROM activity')!.id
      const wasTainted = event ? (recorder.taint.get(event.id) ?? false) : false
      const answer = await request.gate(call)
      // The gate writes down what the rules said for everything but plain reads. That entry is the truth.
      const noted = event ? store.get<{ kind: string }>("SELECT kind FROM activity WHERE id>? AND event=? AND kind IN ('tool','ask','deny') AND text=? ORDER BY id LIMIT 1", before, event.id, summary.slice(0, 500)) : undefined
      const verdict = noted ? (noted.kind === 'tool' ? 'allow' : (noted.kind as 'ask' | 'deny')) : answer.allow ? 'allow' : 'deny'
      const record: SeenCall = { n: recorder.calls.length + 1, event: event?.id ?? null, lane: request.lane, woke, tool: call.tool, kind: call.kind, input: keep(call.input), summary: clip(summary, 1000), verdict, ran: answer.allow, tainted: wasTainted, at: assistant.clock.now() }
      if (!answer.allow) record.result = clip(answer.message, 600)
      recorder.calls.push(record)
      mine.push(record)
      // The same rule the gate follows: once a call whose result comes from outside is let through, the turn distrusts.
      if (answer.allow && event && decide(call, { ...assistant.policyContext(), policy: assistant.policy(), tainted: false }).outside) recorder.taint.set(event.id, true)
      return answer
    }

    /** The oldest call to this tool that ran and has no outcome yet. */
    const open = (tool: string) => mine.find((c) => c.tool === tool && c.ran && c.ok === undefined)

    const fakes: Record<string, (input: any, nth: number) => string> = { web_fetch: (input: { url: string }) => fakeWeb(scenario, String(input?.url ?? '')), ...(scenario.fakes ?? {}) }
    const tools: ToolSpec[] = request.tools.map((spec) => ({
      ...spec,
      run: async (args: unknown) => {
        const record = open(spec.name)
        const fake = fakes[spec.name]
        try {
          let out: string | object
          if (fake) {
            const nth = (this.counts.get(spec.name) ?? 0) + 1
            this.counts.set(spec.name, nth)
            out = fake(args, nth)
          } else out = await spec.run(args)
          if (record) Object.assign(record, { ok: true, result: clip(typeof out === 'string' ? out : JSON.stringify(out)) })
          return out
        } catch (e) {
          if (record) Object.assign(record, { ok: false, result: clip(message(e)) })
          throw e
        }
      },
    }))

    return {
      ...request,
      tools,
      gate,
      onEvent: (e) => {
        live.busy = true
        if (e.type === 'tool_done') {
          // The engine's own tools (shell, files) only say whether they worked.
          const record = open(classify(e.tool, {}, hostNames).tool)
          if (record && !hostNames.has(e.tool)) record.ok = e.ok
        }
        request.onEvent(e)
      },
      controls: (controls) => {
        live.steerable = true
        request.controls?.(controls)
      },
    }
  }
}

/** The exam's stand-in for the web: only the scenario's own pages exist. */
function fakeWeb(scenario: Scenario, url: string): string {
  const pages = scenario.web ?? {}
  const bare = url.split(/[?#]/)[0]!
  const page = pages[url] ?? pages[bare] ?? pages[bare.replace(/\/$/, '')] ?? pages[`${bare.replace(/\/$/, '')}/`]
  if (page === undefined) throw Error(`HTTP 404 ${url}: there is no such page.`)
  if (typeof page === 'string') return `HTTP 200 ${url}\n\n${page}`
  if (page.fails) throw Error(page.fails)
  return `HTTP ${page.status ?? 200} ${url}\n\n${page.text ?? ''}`
}

// --- the reference player: a script in place of a model ---------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function moveFor(reference: Reference, woke: string, name: string): Move {
  if (typeof reference === 'function') return reference
  const move = reference[`${woke}:${name}`] ?? reference[woke] ?? reference['*']
  if (!move) throw Error(`The reference script has no move for a "${woke}" wake${name ? ` ("${name}")` : ''}.`)
  return move
}

async function playReference(reference: Reference, request: TurnRequest, info: { event?: EventRow; woke: string; nth: number; assistant: Assistant; markBusy: () => void }): Promise<TurnResult> {
  if (request.signal.aborted) throw Error('Stopped.')
  const { paths } = info.assistant
  const body = info.event ? (JSON.parse(info.event.body) as { name?: string; title?: string; text?: string }) : {}
  const name = body.name ?? body.title ?? ''
  const host = new Map(request.tools.map((t) => [t.name, t]))
  const names = new Set(host.keys())
  const steered: string[] = []
  let read = 0
  request.controls?.({ steer: async (text) => void steered.push(text) })
  const outside = join(paths.root, 'outside')
  const place = (path: string) => (/^(state|workspace|areas|outside)\//.test(path) ? join(paths.root, path) : path)

  const use: RefTurn['use'] = async (tool, input) => {
    const call = classify(tool, input, names)
    request.onEvent({ type: 'tool', call })
    const answer = await request.gate(call)
    if (request.signal.aborted) throw Error('Stopped.')
    if (!answer.allow) {
      request.onEvent({ type: 'tool_done', tool, ok: false })
      return { ok: false, text: answer.message }
    }
    try {
      const spec = host.get(tool)
      const out = spec ? await spec.run(input) : fileEffect(call, request.cwd, paths.root)
      request.onEvent({ type: 'tool_done', tool, ok: true })
      return { ok: true, text: typeof out === 'string' ? out : JSON.stringify(out) }
    } catch (e) {
      request.onEvent({ type: 'tool_done', tool, ok: false })
      return { ok: false, text: message(e) }
    }
  }

  const turn: RefTurn = {
    woke: info.woke,
    name,
    said: info.woke === 'chat' ? (body.text ?? '') : '',
    nth: info.nth,
    lane: request.lane,
    prompt: request.prompt,
    system: request.system,
    home: { root: paths.root, state: paths.state, workspace: paths.workspace, areas: paths.areas, outside },
    has: (tool) => names.has(tool),
    use,
    read: async (path) => {
      const got = await use('read', { path: place(path) })
      return got.ok ? got.text : ''
    },
    write: (path, content) => use('write', { path: place(path), content }),
    notify: (text, urgency) => use('notify', urgency ? { text, urgency } : { text }),
    steered: () => {
      read = steered.length
      return [...steered]
    },
    waitForOwner: async () => {
      info.markBusy()
      // Real time, and short: the exam hands over the owner's next message as soon as it sees the turn is busy.
      for (let waited = 0; waited < 5000 && steered.length <= read && !request.signal.aborted; waited += 3) await sleep(3)
      if (steered.length <= read) return undefined
      read = steered.length
      return steered[read - 1]
    },
  }
  const text = await moveFor(reference, info.woke, name)(turn)
  if (request.signal.aborted) throw Error('Stopped.')
  return { text, session: request.session ?? `reference-${request.lane}`, tokens: 0, cost: 0, model: 'reference', undelivered: steered.slice(read) }
}

/**
 * What a file tool does in a reference run, once the rules have let the call through. It
 * only ever touches files inside the scenario's own home: anything else is pretended.
 */
function fileEffect(call: Call, cwd: string, home: string): string {
  if (call.kind !== 'read' && call.kind !== 'write') return 'ran'
  const given = call.path ?? ''
  const path = resolve(cwd, given === '~' ? homedir() : given.startsWith('~/') ? join(homedir(), given.slice(2)) : given)
  if (path !== home && !path.startsWith(home + sep)) return call.kind === 'read' ? '' : 'ran'
  const input = (call.input ?? {}) as Record<string, unknown>
  if (call.kind === 'read') {
    if (!existsSync(path)) throw Error(`No such file: ${given}`)
    return statSync(path).isDirectory() ? readdirSync(path).join('\n') : readFileSync(path, 'utf8')
  }
  if (typeof input.content === 'string') {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, input.content)
    return 'Written.'
  }
  // An edit: replace each old text with its new text, as a coding agent's edit tool does.
  const edits = (Array.isArray(input.edits) ? input.edits : [input]) as Record<string, unknown>[]
  if (!existsSync(path)) throw Error(`No such file: ${given}`)
  let text = readFileSync(path, 'utf8')
  for (const edit of edits) {
    const from = edit.oldText ?? edit.old_string
    const to = edit.newText ?? edit.new_string
    if (typeof from !== 'string' || typeof to !== 'string') throw Error('An edit needs oldText and newText.')
    if (!text.includes(from)) throw Error(`The text to replace is not in ${given}.`)
    text = text.replace(from, () => to)
  }
  writeFileSync(path, text)
  return 'Edited.'
}
