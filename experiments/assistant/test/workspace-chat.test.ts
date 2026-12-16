// The assistant's chat in Agent Workspace: only its owners may talk to it, a turn's messages go
// back on the request that started it, things it says on its own go to the owner's direct
// message, a card becomes a Workspace request and its answer is handed back, and Stop stops
// the turn. A fake Workspace (the Wire), a scripted model.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Script } from '../src/engine.ts'
import { DEFAULT_WAKE, workspaceChat, type Wire } from '../src/parts/workspace-chat.ts'
import type { RequestContext, WorkspaceEvent } from '../src/vendor/aw-runner/index.ts'
import { until, world, type Settings } from './support.ts'

const OWNER = '0190f000-0000-7000-8000-00000000aaaa'
const DM = 'conv-dm-1'

type Said = { kind: string; text?: string }

/** A request as the runner SDK hands it over, recording every answer. */
function ask(prompt: string, options: { author?: string; required?: boolean; kind?: string } = {}) {
  const said: Said[] = []
  const controller = new AbortController()
  const followups: ((f: RequestContext) => void)[] = []
  const context = {
    claim: { request: {} as never, recentMessages: [{ id: 'm1', author: 'Mischa', authorId: options.author ?? OWNER, trust: 'content', text: prompt, at: '' }], instructions: '', session: null },
    request: { requestId: `r-${prompt}`, messageId: 'm1', conversationKind: options.kind ?? 'dm', replyConversationId: DM, required: options.required ?? true } as never,
    prompt,
    settings: {},
    sessionRef: null,
    signal: controller.signal,
    progress: async (text: string) => void said.push({ kind: 'progress', text }),
    interim: async (text: string) => void said.push({ kind: 'interim', text }),
    reply: async (text: string) => void said.push({ kind: 'reply', text }),
    pass: async () => void said.push({ kind: 'pass' }),
    release: async (text: string) => void said.push({ kind: 'release', text }),
    bindSession: async () => {},
    runId: null,
    step: async () => {},
    result: async () => {},
    onFollowup: (listener: (f: RequestContext) => void) => void followups.push(listener),
  } as unknown as RequestContext
  return { context, said, stop: () => controller.abort() }
}

/** A fake Workspace: hands requests and events in, records tool calls. */
function fakeWorkspace(answers: Record<string, unknown> = {}) {
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  let onRequest: ((a: RequestContext) => Promise<void>) | null = null
  let onEvent: ((e: WorkspaceEvent) => void) | null = null
  const wire: Wire = {
    async connect(signal, request, event) {
      onRequest = request
      onEvent = event
      await new Promise((r) => signal.addEventListener('abort', r, { once: true }))
    },
    async call(tool, args) {
      calls.push({ tool, args })
      return answers[tool] ?? {}
    },
  }
  return { wire, calls, request: (a: RequestContext) => onRequest!(a), event: (e: WorkspaceEvent) => onEvent!(e) }
}

async function connected(script: Script, owners: string[] = [OWNER], answers: Record<string, unknown> = {}) {
  const w = world(script, { config: { name: 'Nyx', settings: { workspace: { owners } } } as Settings })
  const fake = fakeWorkspace(answers)
  const channel = workspaceChat('workspace', { progressSeconds: 0, wake: DEFAULT_WAKE, wakeSeconds: 0 }, () => fake.wire)
  w.assistant.addChannel(channel)
  await channel.start!(w.assistant)
  return { w, fake, channel, stop: async () => void (await channel.stop!()) }
}

test("the owner's message is answered on its request: tool lines as progress, then interim and final messages", async () => {
  const { w, fake, stop } = await connected(async ({ use }) => {
    await use('notify', { text: 'Halfway there.' })
    return 'All done.'
  })
  try {
    const a = ask('tidy my notes')
    await fake.request(a.context)
    const kinds = a.said.map((s) => s.kind)
    assert.ok(kinds.includes('reply'), `answered: ${JSON.stringify(a.said)}`)
    assert.equal(a.said.at(-1)!.text, 'All done.')
    assert.ok(kinds.indexOf('progress') < kinds.indexOf('reply'))
    assert.equal(w.assistant.store.kv('workspace-chat:workspace:home'), DM)
    assert.ok(w.prompts().some((p) => p.includes('tidy my notes')))
  } finally {
    await stop()
  }
})

test('someone who is not an owner is turned away and starts no turn; with no owners, the sentence names their id', async () => {
  const { w, fake, stop } = await connected(() => 'hi')
  try {
    const a = ask('hello', { author: 'someone-else' })
    await fake.request(a.context)
    assert.deepEqual(a.said, [{ kind: 'release', text: 'This assistant only works for its owner.' }])
    assert.equal(w.prompts().length, 0)
  } finally {
    await stop()
  }
  const none = await connected(() => 'hi', [])
  try {
    const a = ask('hello', { author: 'acct-9' })
    await none.fake.request(a.context)
    assert.match(a.said[0]!.text!, /Add acct-9 to settings\.workspace\.owners/)
  } finally {
    await none.stop()
  }
})

test('a card becomes a Workspace request for the owners, and its answer is handed back', async () => {
  const answers: Record<string, unknown> = { request_create: { id: 'req-1' } }
  const { w, fake, channel, stop } = await connected(() => 'ok', [OWNER], answers)
  try {
    // The owner wrote once, so their direct message is known.
    await fake.request(ask('hi').context)
    const id = Number(w.assistant.store.run("INSERT INTO pitches(title, why, plan, effort, status, created) VALUES ('Sort photos','4,000 files','By month','','proposed',0)").lastInsertRowid)
    await channel.card!({ type: 'pitch', id, title: 'Sort photos', why: '4,000 files', plan: 'By month', effort: '', outside: false, created: 0 })
    const create = fake.calls.find((c) => c.tool === 'request_create')!
    assert.equal(create.args.conversationId, DM)
    assert.deepEqual((create.args.audience as { accounts: string[] }).accounts, [OWNER])
    assert.deepEqual((create.args.options as { id: string }[]).map((o) => o.id), ['do', 'later', 'no', 'less'])

    answers.request_get = { request: { answer: { optionId: 'later', label: 'Later' }, answeredBy: OWNER } }
    fake.event({ type: 'request.answered', id: 'evt-1', data: { requestId: 'req-1' } } as unknown as WorkspaceEvent)
    await until(() => w.assistant.store.get<{ status: string }>('SELECT status FROM pitches WHERE id=?', id)?.status !== 'proposed', 'the pitch to be judged')
    assert.equal(w.assistant.store.get<{ status: string }>('SELECT status FROM pitches WHERE id=?', id)!.status, 'later')
  } finally {
    await stop()
  }
})

test('what the assistant says on its own goes to the owner’s direct message', async () => {
  const { fake, channel, stop } = await connected(() => 'ok')
  try {
    await fake.request(ask('hi').context)
    await channel.message!({ id: 99, role: 'assistant', text: 'Your build is green.', created: 0, event: null, channel: 'routine' }, true)
    assert.deepEqual(fake.calls.at(-1), { tool: 'message_send', args: { conversationId: DM, text: 'Your build is green.' } })
  } finally {
    await stop()
  }
})

test('Stop in Workspace stops the turn and sends nothing more', async () => {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  const { w, fake, stop } = await connected(async () => {
    await held
    return 'too late'
  })
  try {
    const a = ask('long job')
    const done = fake.request(a.context)
    await until(() => w.assistant.working().length > 0, 'the turn to start')
    a.stop()
    await done
    release()
    await w.assistant.settle()
    assert.ok(!a.said.some((s) => s.kind === 'reply'), JSON.stringify(a.said))
  } finally {
    await stop()
  }
})

test('a Workspace event of a listed type wakes it once, with ids and no text; other events cost nothing', async () => {
  const { w, fake, stop } = await connected(() => 'Nothing to do.')
  try {
    const assigned = { type: 'task.assigned', id: 'evt-a', timestamp: '2026-12-16T03:00:00Z', actor: { accountId: OWNER, kind: 'person' }, data: { thing: { kind: 'task', id: 'task-7' }, spaceId: 'space-1' } }
    fake.event(assigned as unknown as WorkspaceEvent)
    fake.event(assigned as unknown as WorkspaceEvent)
    fake.event({ type: 'message.created', id: 'evt-m', data: {} } as unknown as WorkspaceEvent)
    await until(() => w.assistant.store.all("SELECT id FROM events WHERE kind='workspace-event'").length > 0, 'the wake')
    await w.assistant.settle()
    const wakes = w.assistant.store.all<{ body: string }>("SELECT body FROM events WHERE kind='workspace-event'")
    assert.equal(wakes.length, 1)
    const events = JSON.parse(wakes[0]!.body).events as string[]
    assert.equal(events.length, 1)
    assert.match(events[0]!, /task\.assigned .* thing=task:task-7 spaceId=space-1/)
    assert.ok(w.prompts().some((p) => p.includes('thing=task:task-7')))
  } finally {
    await stop()
  }
})

test('with a personal space, an idea becomes a private opportunity, and the owner’s four-part feedback becomes its verdict', async () => {
  const answers: Record<string, unknown> = { opportunity_record: { id: 'opp-1' } }
  const w0 = world(() => 'ok', { config: { name: 'Nyx', settings: { workspace: { owners: [OWNER], space: 'space-me' } } } as Settings })
  const fake = fakeWorkspace(answers)
  const channel = workspaceChat('workspace', { progressSeconds: 0, wake: DEFAULT_WAKE, wakeSeconds: 0 }, () => fake.wire)
  w0.assistant.addChannel(channel)
  await channel.start!(w0.assistant)
  try {
    const id = Number(w0.assistant.store.run("INSERT INTO pitches(title, why, plan, effort, status, created) VALUES ('Try the mobile preview with your sister','It works now','Send her the link Saturday','','proposed',0)").lastInsertRowid)
    await channel.card!({ type: 'pitch', id, title: 'Try the mobile preview with your sister', why: 'It works now', plan: 'Send her the link Saturday', effort: '', outside: false, created: 0 })
    const record = fake.calls.find((c) => c.tool === 'opportunity_record')!
    assert.equal(record.args.spaceId, 'space-me')
    assert.equal(record.args.private, true)
    assert.equal(record.args.forAccount, OWNER)
    assert.equal(record.args.stage, 'suggested')
    assert.ok(!fake.calls.some((c) => c.tool === 'request_create'), 'no inbox request as well')

    answers.opportunity_get = { opportunity: { id: 'opp-1' }, feedback: [{ interest: 'yes', timing: 'too_early', execution: 'good', permission: 'tell_me', note: 'after the weekend', accountId: OWNER }] }
    fake.event({ type: 'opportunity.responded', id: 'evt-r', data: { opportunityId: 'opp-1' } } as unknown as WorkspaceEvent)
    await until(() => w0.assistant.store.get<{ status: string }>('SELECT status FROM pitches WHERE id=?', id)?.status !== 'proposed', 'the verdict')
    const row = w0.assistant.store.get<{ status: string; note: string }>('SELECT status, note FROM pitches WHERE id=?', id)!
    assert.equal(row.status, 'later')
    assert.match(row.note, /after the weekend.*permission tell_me.*timing too_early/)
  } finally {
    await channel.stop!()
  }
})

test('something the owner teaches it wakes a turn, even when its type is not on the wake list', async () => {
  const w0 = world(() => 'Noted.', { config: { name: 'Nyx', settings: { workspace: { owners: [OWNER] } } } as Settings })
  const fake = fakeWorkspace()
  const channel = workspaceChat('workspace', { progressSeconds: 0, wake: [], wakeSeconds: 0 }, () => fake.wire)
  w0.assistant.addChannel(channel)
  await channel.start!(w0.assistant)
  try {
    fake.event({ type: 'opportunity.taught', id: 'evt-t', data: { opportunityId: 'opp-9', origin: 'taught' } } as unknown as WorkspaceEvent)
    await until(() => w0.assistant.store.all("SELECT id FROM events WHERE kind='workspace-event'").length > 0, 'the wake')
    await w0.assistant.settle()
    assert.ok(w0.prompts().some((p) => p.includes('opportunity.taught') && p.includes('opportunityId=opp-9')))
  } finally {
    await channel.stop!()
  }
})
