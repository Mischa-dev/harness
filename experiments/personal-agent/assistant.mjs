import { systemClock } from './clock.mjs'
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Store, clip, uid, next } from './store.mjs'
import { Connections, Workspace, digest, secret } from './connections.mjs'
import { Gateway } from './policy.mjs'
import { think, tool, provider, quarantine } from './harness.mjs'

// Preserve schema structure for calling tools without forwarding server prose.
export function catalogShape(schema) {
  if (!schema || typeof schema !== 'object') return schema
  if (Array.isArray(schema)) return schema.map(catalogShape)
  const maps = [
    'properties',
    'patternProperties',
    'dependentSchemas',
    'definitions',
    '$defs',
    'dependencies',
  ]
  return Object.fromEntries(
    Object.entries(schema)
      .filter(
        ([key]) =>
          !['description', 'title', '$comment', 'examples', 'default', 'markdownDescription'].includes(
            key,
          ),
      )
      .map(([key, value]) => {
        if (['enum', 'const'].includes(key)) return [key, value]
        if (maps.includes(key))
          return [
            key,
            Object.fromEntries(
              Object.entries(value).map(([name, child]) => [name, catalogShape(child)]),
            ),
          ]
        return [key, catalogShape(value)]
      }),
  )
}
const MAX = 5_000_000
const filename = (s) => s.replace(/[^\p{L}\p{N}_. -]/gu, '_').slice(-120)
const describe = (e) =>
  e.name === 'AbortError'
    ? 'Cancelled'
    : /^(Daily call|Model calls|Context limit|Turn limit|Model turn|Owner membership|Unknown project)/.test(
          e.message,
        )
      ? e.message
      : 'Operation failed · ' + e.name
async function extract(bytes, name) {
  if (name.toLowerCase().endsWith('.pdf')) {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const doc = await getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise
    let text = ''
    try {
      for (let i = 1; i <= Math.min(doc.numPages, 40) && text.length < 100000; i++) {
        let page = await doc.getPage(i)
        text += (await page.getTextContent()).items.map((x) => x.str).join(' ') + '\n'
      }
    } finally {
      await doc.destroy()
    }
    return text
  }
  return new TextDecoder('utf8', { fatal: true }).decode(bytes)
}
export class Assistant {
  constructor(c, dir, engine = provider(c), clock = systemClock) {
    this.clock = clock
    this.c = c
    this.engine = engine
    this.dir = join(dir, 'files')
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    this.db = new Store(join(dir, 'assistant.sqlite'), clock)
    this.gateway = new Gateway(this.dir, clock)
    this.connections = new Connections(c.servers)
    this.controllers = new Map()
    this.aw = c.workspace ? new Workspace(c.workspace, (ctx) => this.receive(ctx), clock) : null
    this.ready = !this.aw
    this.busy = false
    this.turns = new Map()
    this.partial = new Map()
  }
  async start() {
    if (this.aw) {
      const identity = await this.aw.verify()
      const binding = digest([this.aw.c.url, identity, this.aw.c.owner, this.aw.c.dm])
      if (this.db.get('binding') && this.db.get('binding') !== binding)
        throw Error('Owner binding changed. Use a new profile.')
      this.db.set('binding', binding)
      this.account = identity
    }
    this.ready = true
  }
  saveFile(name, bytes) {
    if (!bytes.length || bytes.length > MAX) throw Error('File must be 1 byte to 5 MB')
    const f = uid() + '-' + filename(name)
    writeFileSync(join(this.dir, f), bytes, { flag: 'wx', mode: 0o600 })
    return f
  }
  file(id) {
    if (!/^[0-9a-f-]{13}-/.test(id) || !readdirSync(this.dir).includes(id)) throw Error('Unknown file')
    return readFileSync(join(this.dir, id))
  }
  propose(action, parent) {
    const occurrence = this.db.job(parent)
    const id = digest([parent, occurrence?.cron ? occurrence.due : null, action]).slice(0, 16)
    this.db.enqueue('action', action, { id, parent, status: 'approval' })
    return { id, status: this.db.job(id).status, review: 'Open Activity or use /review ' + id }
  }
  decide(id, choice) {
    const row = this.db.job(id)
    if (!row) throw Error('Unknown job')
    if (choice === 'cancel') {
      if (row.status === 'running' && row.kind === 'action')
        throw Error('Action already dispatched. Check its result.')
      this.db.run(
        "UPDATE jobs SET status='cancelled' WHERE id=? AND status IN ('queued','running','approval','waiting')",
        id,
      )
      this.controllers.get(id)?.abort()
    } else {
      if (row.status !== 'approval' || (choice === 'approve' && this.clock.now() - row.stamp > 86400000))
        throw Error('Approval expired or already handled')
      this.db.run(
        "UPDATE jobs SET status=? WHERE id=? AND status='approval'",
        choice === 'approve' ? 'queued' : 'declined',
        id,
      )
    }
    this.db.event(id, choice)
  }
  notify(text, id) {
    return this.gateway.operation('owner', 'notify', { text, id }, undefined, (a) =>
      this.aw.send(a.text, a.id),
    )
  }
  async perform(action, signal, id) {
    const row = this.db.job(id)
    if (row?.kind !== 'action' || row.status !== 'running' || row.body !== JSON.stringify(action))
      throw Error('Approval required')
    return this.gateway.operation('approved', action.type, action, signal, (approved) =>
      this.#executeApproved(approved, signal, id),
    )
  }
  async #executeApproved(action, signal, id) {
    signal.throwIfAborted()
    switch (action.type) {
      case 'mcp':
        return this.connections.invoke(action, signal)
      case 'skill':
        return this.db.save(action.name, action.value, 'skill', id)
      case 'schedule': {
        const { cron, when, goal } = action
        const due = cron ? next(cron, this.c.timezone, this.clock.now()) : Date.parse(when)
        if (!Number.isFinite(due) || due <= this.clock.now()) throw Error('Schedule must be in future')
        return {
          scheduled: this.db.enqueue('scheduled', { goal }, { due, cron, parent: id }),
          next: new Date(due),
        }
      }
      case 'launch': {
        const { key, taskId, prompt, version } = action
        const task = await this.aw.task(key, taskId)
        if (task.version !== version || task.archived) throw Error('Task changed')
        signal.throwIfAborted()
        const result = await this.aw.call('task_launch', {
          taskIds: [task.id],
          attempts: 1,
          prompt,
          clientRequestId: id,
        })
        for (const run of result.launches) {
          this.db.enqueue(
            'monitor',
            { key, launchId: run.id, runId: run.runId, goal: task.key },
            { parent: id, due: this.clock.now() + 60000 },
          )
        }
        return result
      }
      default:
        throw Error('Unknown action')
    }
  }
  tools(scope, job, background, question) {
    const s = this.db,
      privateTurn = scope === 'private'
    const tools = []
    const add = (name, desc, fields, handler) =>
      tools.push(
        tool(
          this.gateway,
          privateTurn ? 'private' : 'project',
          name,
          desc,
          fields,
          async (args, signal) => {
            const output = await handler(args, signal)
            if (name === 'find_tools')
              return output
                .filter(({ tool }) => !tool || /^[A-Za-z0-9_.-]{1,128}$/.test(tool))
                .map(({ server, tool, input, permission, error }) => ({
                  server,
                  tool,
                  permission,
                  error,
                  input: catalogShape(input),
                }))
            if (
              [
                'project_memory',
                'tasks',
                'task',
                'read_file',
                'web_search',
                'job_result',
                'files',
              ].includes(name) ||
              (name === 'use_tool' && !output?.review)
            ) {
              return quarantine(name, output, {
                engine: this.engine,
                config: this.c,
                store: s,
                background,
                job,
                signal: signal ?? this.clock.timeout(60000),
              })
            }
            return output
          },
        ),
      )
    if (this.aw) {
      const keyOf = (key) => {
        if (!privateTurn && key !== scope) throw Error('Different project')
        return key
      }
      add(
        'project_memory',
        'Current guide, project memory page and tasks',
        { key: 'Project key', 'topic?': 'Optional phrase' },
        (a) => this.aw.project(keyOf(a.key), a.topic),
      )
      add(
        'tasks',
        'Search open tasks',
        { key: 'Project key', 'query?': 'Search text', 'blocked?': { type: 'boolean' } },
        (a) => this.aw.tasks(keyOf(a.key), a.blocked, a.query),
      )
      add('task', 'Read a task and criteria', { key: 'Project key', id: 'Task key or UUID' }, (a) =>
        this.aw.task(keyOf(a.key), a.id),
      )
    }
    if (!privateTurn) return tools
    add('responsibilities', 'List queued, active and pending jobs for this owner', {}, () =>
      s.all(
        "SELECT id,kind,status,due,cron,substr(json_extract(body,'$.goal'),1,300) goal FROM jobs WHERE status IN ('queued','running','approval') ORDER BY due LIMIT 30",
      ),
    )
    add(
      'job_result',
      'Inspect a prior job before continuing work',
      { id: 'Job id' },
      (a) => s.job(a.id) ?? 'Job not found',
    )
    if (this.aw)
      add(
        'delegate_task',
        'Request approval to launch a Workspace agent on an existing task',
        { key: 'Project key', taskId: 'Task key or UUID', prompt: 'Scope and desired outcome' },
        async (a) => {
          const task = await this.aw.task(a.key, a.taskId)
          return this.propose(
            { ...a, type: 'launch', taskId: task.id, title: task.title, version: task.version },
            job,
          )
        },
      )
    add(
      'find_tools',
      'Search connected MCP catalogs. Search for web, calendar, mail etc.',
      { query: 'Space-separated keywords', 'server?': 'Limit to one configured connection' },
      (a) => this.connections.search(a.query, a.server),
    )
    add(
      'use_tool',
      'Use an exact catalog entry. Arguments are a JSON string. Unlisted automatic permissions require owner approval.',
      { server: 'Connection name', name: 'Tool name', json: 'JSON object' },
      async (a, signal) => {
        const args = JSON.parse(a.json)
        const { approved, version } = await this.connections.inspect(a.server, a.name, args)
        const action = { type: 'mcp', server: a.server, name: a.name, args, version }
        s.event(job, a.server + ' / ' + a.name)
        if (!approved) return this.propose(action, job)
        return {
          external: await this.gateway.operation('read', 'mcp_read', action, signal, (a) =>
            this.connections.invoke(a, signal),
          ),
        }
      },
    )
    if (this.c.searchKeyEnv)
      add(
        'web_search',
        'Search the web with Brave. Use public terms only.',
        { query: 'Search terms' },
        async ({ query }, signal) => {
          const res = await fetch(
            'https://api.search.brave.com/res/v1/web/search?count=6&q=' + encodeURIComponent(query),
            { headers: { 'X-Subscription-Token': secret(this.c.searchKeyEnv) }, signal },
          )
          if (!res.ok) throw Error('Search unavailable')
          return (await res.json()).web?.results.map(({ title, url, description }) => ({
            title,
            url,
            description,
          }))
        },
      )
    add('history', 'Search past private conversations', { query: 'Specific keywords' }, (a) =>
      s.history(scope, a.query),
    )
    add('recall', 'Find relevant personal facts, feedback or procedures', { query: 'Keywords' }, (a) =>
      s.recall(a.query),
    )
    if (!background) {
      add(
        'remember',
        'Save one exact owner statement as a tentative observation',
        { name: 'Stable topic', quote: 'Exact sentence' },
        (a) => {
          if (!question.includes(a.quote) || a.quote.includes('?') || a.quote.length < 6)
            return 'Only explicit statements can be saved'
          return s.save(a.name, a.quote, 'observation', job)
        },
      )
      add(
        'delegate',
        'Start an independent private background research job. Child can use reads but cannot spawn children.',
        { goal: 'Self-contained task with stopping point' },
        (a) => {
          if (s.one("SELECT count(*) n FROM jobs WHERE parent=? AND kind='research'", job).n >= 2)
            throw Error('Delegation limit')
          return {
            queued: s.enqueue('research', a, { parent: job, id: digest([job, a.goal]).slice(0, 16) }),
          }
        },
      )
      add(
        'schedule',
        'Propose a one-time or recurring responsibility. Use one of when or cron.',
        { goal: 'What to do', 'when?': 'ISO with UTC offset', 'cron?': 'Five-field cron expression' },
        (a) => {
          if (
            Boolean(a.when) === Boolean(a.cron) ||
            !Number.isFinite(
              a.cron ? next(a.cron, this.c.timezone, this.clock.now()) : Date.parse(a.when),
            )
          )
            throw Error('Invalid schedule')
          return this.propose({ ...a, type: 'schedule' }, job)
        },
      )
    }
    add(
      'propose_skill',
      'Propose a reusable text procedure or revision for owner review',
      { name: 'Skill topic', value: 'When to apply, steps and evidence from experience' },
      (a) => this.propose({ ...a, type: 'skill' }, job),
    )
    add('files', 'List private files', {}, () =>
      readdirSync(this.dir).map((id) => ({ id, size: statSync(join(this.dir, id)).size })),
    )
    add(
      'read_file',
      'Read text or PDF attachment, by character offset',
      { id: 'File ID', 'offset?': { type: 'integer', minimum: 0 } },
      async ({ id, offset = 0 }) => (await extract(this.file(id), id)).slice(offset, offset + 10000),
    )
    add(
      'write_file',
      'Create a new private downloadable text file. Return its ID to the owner.',
      { name: 'File name', text: 'UTF-8 content' },
      (a) => ({ file: this.saveFile(a.name, Buffer.from(a.text)) }),
    )
    return tools
  }
  async run(
    question,
    { scope = 'private', job = uid(), signal, background = false, images = [], extra, progress } = {},
  ) {
    const s = this.db,
      controller = new AbortController()
    this.controllers.set(job, controller)
    const cancel = AbortSignal.any([
      controller.signal,
      this.clock.timeout(background ? 240000 : 120000),
      ...(signal ? [signal] : []),
    ])
    try {
      const context = {
        keys: scope === 'private' ? Object.keys(this.c.workspace?.projects ?? {}) : [scope],
        servers: scope === 'private' ? Object.keys(this.c.servers ?? {}) : [],
        extra,
        notes: scope === 'private' ? s.recall(question) : [],
        recent:
          scope === 'private' && !background
            ? s
                .all(
                  'SELECT role,substr(body,1,700) text FROM chat WHERE scope=? ORDER BY id DESC LIMIT 10',
                  scope,
                )
                .reverse()
            : [],
      }
      s.event(job, background ? 'Background review' : 'Conversation')
      const tools = this.tools(scope, job, background, question)
      const reflection = s.job(job)?.kind === 'reflection'
      if (images.length)
        context.attachments = await quarantine(
          'image',
          'Describe the images',
          { engine: this.engine, config: this.c, store: s, background, job, signal: cancel },
          images,
        )
      const answer = await think({
        engine: this.engine,
        config: this.c,
        store: s,
        tools: reflection ? tools.filter((t) => t.name === 'propose_skill') : tools,
        context,
        question,
        job,
        signal: cancel,
        background,
        onProgress: progress,
        onDelta: (t) =>
          scope === 'private' && !background && this.partial.set(job, (this.partial.get(job) ?? '') + t),
      })
      const pending = s.all("SELECT id FROM jobs WHERE status='approval' AND parent=?", job)
      return (
        answer +
        (pending.length
          ? '\n\nAwaiting review · ' + pending.map((p) => '/review ' + p.id).join(', ')
          : '')
      )
    } finally {
      this.controllers.delete(job)
      this.partial.delete(job)
    }
  }
  async command(text, source) {
    const [, op, arg = ''] = text.match(/^\/(\S+)\s*([\s\S]*)$/) ?? []
    const s = this.db
    switch (op) {
      case 'pause':
      case 'resume':
        if (op === 'resume') await this.gateway.resume()
        s.set('paused', op === 'pause' ? 'yes' : 'no')
        return 'Background queue ' + (op === 'pause' ? 'paused' : 'resumed')
      case 'remember':
      case 'teach': {
        const i = arg.indexOf('=')
        if (i < 1) return 'Use /' + op + ' topic = detail'
        return s.save(
          arg.slice(0, i),
          arg.slice(i + 1).trim(),
          op === 'teach' ? 'demonstration' : 'explicit',
          source,
        )
      }
      case 'memory':
        return clip(
          arg ? s.recall(arg) : s.all('SELECT * FROM notes ORDER BY stamp DESC LIMIT 15'),
          6000,
        )
      case 'forget':
        return s.forget(arg) ? 'Note removed. Chat history is separate.' : 'No matching note.'
      case 'review':
        return clip(s.job(arg) ?? 'Unknown job', 6500)
      case 'approve':
      case 'decline':
      case 'cancel': {
        const row = s.job(arg)
        if (op === 'approve' && row?.body.length > 5200) return 'Review the full action in Activity.'
        this.decide(arg, op)
        return s.job(arg).status
      }
      case 'jobs':
      case 'status':
        return clip(
          s.all(
            "SELECT id,kind,status,datetime(due/1000,'unixepoch') utc FROM jobs ORDER BY stamp DESC LIMIT 15",
          ),
        )
      case 'watch':
      case 'unwatch': {
        if (!this.aw) return 'Workspace not configured'
        const k = 'watch:' + arg
        if (op === 'unwatch') {
          s.set(k, '')
          return 'Stopped watching ' + arg
        }
        const tasks = await this.aw.tasks(arg, true)
        if (tasks.nextCursor) throw Error('Too many blockers')
        s.set(k, JSON.stringify(tasks.tasks.map((t) => t.id)))
        return 'Watching ' + arg + ' for new blockers.'
      }
      case 'project': {
        const [key, ...q] = arg.split(' ')
        return clip(await this.aw.project(key, q.join(' ')), 6500)
      }
      case 'feedback': {
        const [id, rating, ...rest] = arg.split(' ')
        return this.rate(id, rating, rest.join(' '))
      }
      case 'deliver': {
        if (!this.aw) return 'Workspace not configured'
        await this.gateway.operation('owner', 'notify', { arg }, undefined, (a) =>
          this.aw.upload(a.arg, this.file(a.arg), 'application/octet-stream', source),
        )
        return 'Delivered to your Workspace DM.'
      }
      default:
        return '/project KEY · /watch KEY · /unwatch KEY · /remember topic = detail · /teach topic = example · /memory · /forget topic · /jobs · /review ID · /approve ID · /decline ID · /cancel ID · /feedback ID useful|later|irrelevant reason · /deliver FILE'
    }
  }
  rate(id, rating, reason) {
    const row = this.db.job(id)
    if (!row || !['useful', 'later', 'irrelevant'].includes(rating)) throw Error('Invalid feedback')
    const topic = JSON.parse(row.body).goal ?? row.kind
    if (row.kind === 'action') throw Error('Rate the result of work instead')
    if (this.c.reflect && reason && row.result && this.db.get('reflected') !== this.clock.day()) {
      this.db.set('reflected', this.clock.day())
      this.db.enqueue('reflection', {
        goal:
          'Learn from explicit owner feedback. Consider a reusable improvement for similar future work. Only use propose_skill if supported by the evidence, else PASS. Do not change permissions. Evidence: ' +
          clip({ topic, result: row.result, rating, reason }, 3500),
      })
    }
    return this.db.save(
      'Feedback ' + id,
      clip(
        { topic: clip(topic, 400), result: clip(row.result, 400), rating, reason: clip(reason, 500) },
        1800,
      ),
      'feedback',
      id,
    )
  }
  async receive(ctx) {
    ctx.onFollowup((child) =>
      this.receive(child).catch(() => child.release('Could not process follow-up').catch(() => {})),
    )
    const r = ctx.request,
      m = ctx.claim.recentMessages.find((x) => x.id === r.messageId)
    const privateTurn =
      r.conversationKind === 'dm' &&
      r.conversationId === this.aw.c.dm &&
      r.replyConversationId === this.aw.c.dm
    let scope = privateTurn
      ? 'private'
      : Object.entries(this.aw.c.projects ?? {}).find(([, id]) => id === r.spaceId)?.[0]
    if (
      !scope ||
      !m ||
      m.removed ||
      m.authorId !== this.aw.c.owner ||
      (!privateTurn && !['channel', 'thread'].includes(r.conversationKind))
    )
      return r.required ? ctx.release('Outside owner scope') : ctx.pass()
    if (
      !r.required &&
      !r.mentioned &&
      !r.followsRequestId &&
      !this.db.get('answered:' + r.conversationId)
    )
      return ctx.pass()
    let files = []
    if (privateTurn) {
      const { messages } = await this.aw.call('conversation_get', {
        conversationId: r.conversationId,
        aroundMessageId: r.messageId,
        markRead: false,
        limit: 5,
      })
      const live = messages.find((x) => x.id === r.messageId && !x.removed && x.authorId === m.authorId)
      if (!live) return ctx.release('Message no longer available')
      for (const f of (live.attachments ?? []).slice(0, 4)) {
        if (f.size > MAX) continue
        const data = await this.aw.call('file_get', { fileId: f.fileId })
        if (data.dataBase64) files.push(this.saveFile(f.name, Buffer.from(data.dataBase64, 'base64')))
        else if (data.text) files.push(this.saveFile(f.name, Buffer.from(data.text)))
        else if (data.downloadUrl) {
          const res = await fetch(endpoint(data.downloadUrl), { signal: this.clock.timeout(20000) })
          if (res.ok) files.push(this.saveFile(f.name, Buffer.from(await res.arrayBuffer())))
        }
      }
    }
    const answer = await this.chat(ctx.prompt, {
      scope,
      files,
      id: r.requestId,
      signal: ctx.signal,
      progress: (t) => ctx.progress('Using ' + t),
      extra: privateTurn
        ? undefined
        : {
            messages: ctx.claim.recentMessages
              .filter((x) => !x.removed && x.authorId === this.aw.c.owner)
              .slice(-6)
              .map((x) => clip(x.text, 700)),
          },
    })
    if (!ctx.signal.aborted) {
      await this.gateway.operation('owner', 'notify', { answer: clip(answer, 7000) }, ctx.signal, (a) =>
        this.aw.runner.tools.send(r.requestId, r.generation, a.answer, { clientRequestId: r.requestId }),
      )
      if (!privateTurn) this.db.set('answered:' + r.replyConversationId, 'yes')
    }
  }
  async chat(text, { scope = 'private', files = [], id = uid(), ...opts } = {}) {
    const prev = this.turns.get(scope) ?? Promise.resolve()
    const active = prev
      .catch(() => {})
      .then(async () => {
        opts.signal?.throwIfAborted()
        const s = this.db
        if (scope === 'private' && text.startsWith('/')) return this.command(text.trim(), id)
        const images = []
        for (const f of files) {
          const ext = f.split('.').at(-1).toLowerCase()
          if (['png', 'jpg', 'jpeg', 'webp'].includes(ext))
            images.push({
              type: 'image',
              mimeType: 'image/' + (ext === 'jpg' ? 'jpeg' : ext),
              data: this.file(f).toString('base64'),
            })
        }
        const q = text + (files.length ? '\nAttachment IDs: ' + files.join(', ') : '')
        let answer
        try {
          answer = await this.run(q, { scope, job: id, images, ...opts })
        } catch (e) {
          s.event(id, describe(e))
          throw e
        }
        if (scope === 'private') {
          s.say(scope, 'user', q)
          s.say(scope, 'assistant', answer)
        }
        s.event(id, 'Answered')
        return answer
      })
    this.turns.set(scope, active)
    try {
      return await active
    } finally {
      if (this.turns.get(scope) === active) this.turns.delete(scope)
    }
  }
  async checkFeeds() {
    const s = this.db
    for (const [name, feed] of Object.entries(this.c.feeds ?? {})) {
      const key = 'feed:' + name
      if (Number(s.get(key + ':due')) > this.clock.now()) continue
      s.set(key + ':due', String(this.clock.now() + Math.max(15, feed.minutes ?? 60) * 60000))
      try {
        const { approved, version } = await this.connections.inspect(feed.server, feed.name, feed.args)
        if (!approved) throw Error('A feed must be explicitly marked read-only')
        const signal = this.clock.timeout(30000)
        const value = await this.gateway.operation('read', 'feed', { ...feed, version }, signal, (a) =>
          this.connections.invoke(a, signal),
        )
        const hash = digest(value),
          prior = s.get(key)
        if (prior === hash) continue
        if (prior) {
          s.enqueue('change', { goal: feed.goal, feed: name, hash })
          s.event(name, 'Source changed')
        }
        s.set(key, hash)
      } catch (e) {
        s.event(name, describe(e))
      }
    }
  }
  async scan() {
    const s = this.db
    if (!this.aw || Number(s.get('scan')) > this.clock.now()) return
    s.set('scan', String(this.clock.now() + 900000))
    for (const key of Object.keys(this.aw.c.projects ?? {})) {
      const k = 'watch:' + key,
        previous = s.get(k)
      if (!previous) continue
      try {
        const { tasks, nextCursor } = await this.aw.tasks(key, true)
        if (nextCursor || s.get(k) !== previous) continue
        let added = tasks.filter((t) => !JSON.parse(previous).includes(t.id))
        if (added.length) {
          const ids = added.map((t) => t.key)
          s.enqueue('scout', {
            goal:
              'Investigate newly blocked ' +
              key +
              ' tasks ' +
              ids.join(', ') +
              '. Read current evidence. Suggest a useful next step or PASS if redundant.',
            key,
            ids,
          })
        }
        s.set(k, JSON.stringify(tasks.map((t) => t.id)))
      } catch (e) {
        s.event('watch', describe(e))
      }
    }
  }
  async tick() {
    if (!this.ready || this.busy || this.db.get('paused') === 'yes') return
    this.busy = true
    const s = this.db
    try {
      await this.scan()
      if (this.c.feeds) await this.checkFeeds()
      const row = s.one(
        "SELECT * FROM jobs WHERE status='queued' AND due<=? AND (?=0 OR kind IN ('action','monitor')) ORDER BY kind='action' DESC,due LIMIT 1",
        this.clock.now(),
        Number(s.exhausted(this.c, 'background')),
      )
      if (!row) return
      const { id, kind, cron } = row,
        body = JSON.parse(row.body)
      if (!s.run("UPDATE jobs SET status='running' WHERE id=? AND status='queued'", id).changes) return
      s.event(id, 'Started ' + kind)
      try {
        let result,
          notify = true
        if (kind === 'action') {
          if (this.clock.now() - row.stamp > 86400000) throw Error('Approval expired')
          result = clip(await this.perform(body, this.clock.timeout(60000), id), 6000)
        } else if (kind === 'monitor') {
          const spaceId = await this.aw.space(body.key)
          let run
          if (!body.runId) {
            const list = await this.aw.call('launch_list', { spaceId })
            const launch = [...list.queued, ...list.recent].find((l) => l.id === body.launchId)
            if (!launch) throw Error('Launch missing')
            body.runId = launch.runId
            if (!body.runId) run = { state: launch.state, url: launch.threadUrl ?? '', spaceId }
          }
          if (body.runId) run = await this.aw.call('run_get', { runId: body.runId })
          if (run.spaceId !== spaceId) throw Error('Scope changed')
          if (
            !['done', 'refused', 'interrupted', 'failed', 'cancelled', 'not_started'].includes(
              run.state,
            ) &&
            this.clock.now() - row.stamp < 86400000
          ) {
            if (run.state === 'waiting' && row.result !== 'waiting') {
              const message = body.goal + ' needs your attention in Workspace. ' + run.url
              s.say('private', 'assistant', message)
              await this.notify(message, id + '-waiting').catch(() =>
                s.event(id, 'Could not send notice'),
              )
            }
            s.run(
              "UPDATE jobs SET status='queued',due=?,result=?,body=? WHERE id=? AND status='running'",
              this.clock.now() + 300000,
              run.state,
              JSON.stringify(body),
              id,
            )
            return
          }
          result = body.goal + ' · ' + run.state + ' ' + run.url
        } else {
          let valid = true
          if (kind === 'change')
            valid = s.get('feed:' + body.feed) === body.hash && Boolean(this.c.feeds?.[body.feed])
          if (kind === 'scout')
            valid =
              Boolean(s.get('watch:' + body.key)) &&
              (await this.aw.tasks(body.key, true)).tasks.some((t) => body.ids.includes(t.key))
          result = valid
            ? await this.run(body.goal, {
                job: id,
                background: true,
                extra: { previousResult: clip(row.result, 1500) },
              })
            : 'PASS'
          if (
            kind === 'scout' &&
            (!s.get('watch:' + body.key) ||
              !(await this.aw.tasks(body.key, true)).tasks.some((t) => body.ids.includes(t.key)))
          )
            result = 'PASS'
          notify = result.trim() !== 'PASS'
        }
        if (s.job(id).status !== 'running') return
        s.run(
          'UPDATE jobs SET status=?,due=?,result=? WHERE id=?',
          cron ? 'queued' : 'done',
          cron
            ? Math.max(this.clock.now() + 60000, next(cron, this.c.timezone, this.clock.now()))
            : row.due,
          result,
          id,
        )
        if (cron) {
          s.set('errors:' + id, '0')
          s.set('budget:' + id, '0')
        }
        s.event(id, notify ? 'Result available' : 'Passed quietly')
        if (notify) {
          const text =
            kind === 'action'
              ? 'Reviewed action ' + id + ' returned a result. See Activity or /review ' + id
              : result + '\n\nActivity · ' + id
          s.say('private', 'assistant', text)
          if (this.aw && (!['scout', 'change'].includes(kind) || s.get('alert') !== this.clock.day())) {
            if (['scout', 'change'].includes(kind)) s.set('alert', this.clock.day())
            await this.notify(text, digest([id, row.due])).catch(() =>
              s.event(id, 'Delivery unconfirmed · see Activity'),
            )
          }
        }
      } catch (e) {
        if (e.message.startsWith('Daily call')) {
          const attempts = Number(s.get('budget:' + id) ?? 0) + 1
          s.set('budget:' + id, String(attempts))
          if (attempts >= 2)
            s.run(
              "UPDATE jobs SET status='failed',result=? WHERE id=? AND status='running'",
              'Daily budget too small to complete this job. Increase it or narrow the task.',
              id,
            )
          else s.run("UPDATE jobs SET status='queued' WHERE id=? AND status='running'", id)
        } else if (cron) {
          const failures = Number(s.get('errors:' + id) ?? 0) + 1
          s.set('errors:' + id, String(failures))
          s.run(
            "UPDATE jobs SET status=?,due=?,result=? WHERE id=? AND status='running'",
            failures >= 3 ? 'failed' : 'queued',
            Math.max(this.clock.now() + 900000, next(cron, this.c.timezone, this.clock.now())),
            describe(e),
            id,
          )
        } else
          s.run(
            "UPDATE jobs SET status=?,result=? WHERE id=? AND status='running'",
            kind === 'action' ? 'uncertain' : 'failed',
            describe(e),
            id,
          )
        s.event(id, describe(e))
      }
    } finally {
      this.busy = false
    }
  }
}
