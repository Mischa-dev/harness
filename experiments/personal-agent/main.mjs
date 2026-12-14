import { readFileSync, mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { Assistant } from './assistant.mjs'
import { secret } from './connections.mjs'
import { uid } from './store.mjs'

export function snapshot(a) {
  const s = a.db
  return {
    name: a.c.name,
    projects: Object.keys(a.c.workspace?.projects ?? {}),
    servers: Object.keys(a.c.servers ?? {}),
    history: s.all("SELECT * FROM chat WHERE scope='private' ORDER BY id DESC LIMIT 80").reverse(),
    jobs: s.all("SELECT * FROM jobs ORDER BY status='approval' DESC,stamp DESC LIMIT 100"),
    events: s.all('SELECT * FROM events ORDER BY id DESC LIMIT 80'),
    notes: s.all('SELECT * FROM notes ORDER BY stamp DESC'),
    versions: s.all('SELECT * FROM revisions ORDER BY stamp DESC LIMIT 100'),
    usage: s.all('SELECT * FROM usage WHERE d=?', s.clock.day()),
    active: [...a.controllers.keys()],
    streaming: [...a.partial.values()].join('\n'),
  }
}
export function dashboard(users) {
  const html = readFileSync(new URL('./activity.html', import.meta.url))
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    const end = (value, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    if (req.url === '/' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(html)
    }
    const a = users.get(req.headers.authorization)
    if (!a || !a.ready) return end({ error: 'Sign in with your profile key.' }, 401)
    try {
      if (req.url === '/state') return end(snapshot(a))
      if (req.method !== 'POST') return end({}, 404)
      let raw = '',
        size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 7200000) return end({}, 413)
        raw += chunk.toString('binary')
      }
      const b = JSON.parse(Buffer.from(raw, 'binary').toString())
      switch (req.url) {
        case '/chat': {
          if (
            typeof b.text !== 'string' ||
            b.text.length > 24000 ||
            (!b.text.trim() && !b.files?.length) ||
            (b.files?.length ?? 0) > 4
          )
            throw Error()
          const result = await a.chat(b.text, { files: b.files })
          return end({ result })
        }
        case '/file':
          return end({ id: a.saveFile(b.name, Buffer.from(b.bytes, 'base64')) })
        case '/download': {
          const bytes = a.file(b.id)
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': 'attachment',
          })
          return res.end(bytes)
        }
        case '/decision':
          if (!['approve', 'decline', 'cancel'].includes(b.choice)) throw Error()
          a.decide(b.id, b.choice)
          return end({})
        case '/stop':
          a.controllers.get(b.id)?.abort()
          return end({})
        case '/forget':
          a.db.forget(b.name)
          return end({})
        case '/feedback':
          a.rate(b.id, b.rating, b.reason)
          return end({})
        case '/restore': {
          const note = a.db.one('SELECT * FROM revisions WHERE id=?', b.id)
          a.db.save(note.name, note.value, 'skill', 'restored ' + b.id)
          return end({})
        }
        case '/files':
          return end((await import('node:fs')).readdirSync(a.dir))
        default:
          return end({}, 404)
      }
    } catch (e) {
      end(
        {
          error:
            /^(Daily call|Invalid|Unknown|Model turn|Approval expired|Turn limit|Cancelled|Context limit|Model calls)/.test(
              e.message,
            )
              ? e.message
              : 'Could not complete that request. Check Activity and connection settings.',
        },
        400,
      )
    }
  })
}
async function main() {
  process.umask(0o077)
  const file = resolve(process.argv[2] ?? 'profiles.json')
  if (!existsSync(file)) {
    const [{ provider, model, baseUrl }] = JSON.parse(
      readFileSync(new URL('./profiles.example.json', import.meta.url), 'utf8'),
    )
    const defaults = { provider, model, baseUrl }
    writeFileSync(
      file,
      JSON.stringify(
        [
          {
            id: 'me',
            name: 'Assistant',
            ...defaults,
            access: randomBytes(32).toString('hex'),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            servers: {},
          },
        ],
        null,
        2,
      ),
      { flag: 'wx' },
    )
    console.log('Created ' + file + '. Configure your provider and use access to sign in.')
    return
  }
  const users = new Map(),
    ids = new Set(),
    agents = new Set()
  const stop = new AbortController()
  for (const c of JSON.parse(readFileSync(file, 'utf8'))) {
    const key = c.access ?? secret(c.accessEnv)
    if (
      !/^[a-zA-Z0-9_-]+$/.test(c.id) ||
      ids.has(c.id.toLowerCase()) ||
      key.length < 24 ||
      users.has('Bearer ' + key) ||
      Object.hasOwn(c.workspace?.projects ?? {}, 'private')
    )
      throw Error('Invalid profile or duplicate identity')
    ids.add(c.id.toLowerCase())
    const dir = resolve(process.env.PERSONAL_DATA ?? 'data', c.id)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const a = new Assistant(c, dir)
    await a.start()
    const identity = a.account
    if (identity && agents.has(identity)) throw Error('Duplicate Workspace agent')
    if (identity) agents.add(identity)
    users.set('Bearer ' + key, a)
  }
  const server = dashboard(users)
  const port = Number(process.env.PORT ?? 7431)
  server.listen(port, '127.0.0.1', () => {
    console.log('Activity and chat at http://127.0.0.1:' + port)
    for (const a of users.values()) {
      a.aw?.runner.connect({ signal: stop.signal }).catch((e) => a.db.event('workspace', e.name))
      setInterval(() => a.tick().catch((e) => a.db.event('scheduler', e.name)), 3000).unref()
    }
  })
  async function shutdown() {
    stop.abort()
    server.close()
    for (const a of users.values()) {
      for (const c of a.controllers.values()) c.abort()
      await a.connections.close()
    }
    process.exit()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main()
