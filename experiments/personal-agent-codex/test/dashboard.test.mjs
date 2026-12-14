import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { profile, serve, scratch, reply, call, say } from './fixture.mjs'

test(
  'dashboard → Codex → Rust → private draft → owner approval → saved procedure',
  { timeout: 30000 },
  async (t) => {
    const cwd = scratch(t)
    const path = (file) => fileURLToPath(new URL('../' + file, import.meta.url))
    const start = ['--import', path('defaults.mjs'), path('.runtime/main.mjs')]
    const env = { PATH: process.env.PATH, HOME: cwd, PERSONAL_DATA: join(cwd, 'unused-pi-data') }
    const output = execFileSync(process.execPath, start, { cwd, env, encoding: 'utf8' })
    const file = join(cwd, 'profiles.json')
    const [config] = JSON.parse(readFileSync(file))
    assert.equal(config.provider, 'codex')
    assert.match(output, /Created/)
    assert.ok(config.access.length >= 24 && !output.includes(config.access))
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0)
    const { baseUrl, trace } = await serve(t, (_, round) => {
      if (round === 1)
        return reply(call('write_file', { name: 'notes.txt', text: 'Review before sharing.' }))
      if (round === 2)
        return reply(
          call(
            'propose_skill',
            { name: 'drafts', value: 'Keep draft notes private until review.' },
            '2',
          ),
        )
      return reply(say('I saved your draft. The new procedure is waiting for review.'))
    })
    writeFileSync(file, JSON.stringify([{ ...config, ...profile, baseUrl }]))
    const reservation = createServer()
    reservation.listen(0, '127.0.0.1')
    await once(reservation, 'listening')
    const { port } = reservation.address()
    await new Promise((resolve) => reservation.close(resolve))
    const service = spawn(process.execPath, start, {
      cwd,
      env: { ...env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const done = once(service, 'close')
    t.after(async () => {
      service.kill()
      await done
    })
    const started = await Promise.race([once(service.stdout, 'data'), done.then(() => [])])
    assert.match(String(started[0]), /Activity and chat at/)
    const url = 'http://127.0.0.1:' + port
    const request = (endpoint, body) =>
      fetch(url + endpoint, {
        headers: { authorization: 'Bearer ' + config.access, 'content-type': 'application/json' },
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(12000),
      })
    const state = async () => (await request('/state')).json()
    assert.equal((await fetch(url + '/state')).status, 401)
    assert.match(await (await fetch(url)).text(), /Personal assistant/)
    const chat = await request('/chat', { text: 'Make a private draft and propose a procedure.' })
    assert.equal(chat.status, 200)
    assert.match((await chat.json()).result, /Awaiting review/)
    const snapshot = await state()
    assert.equal(snapshot.usage[0].calls, 3)
    const task = snapshot.jobs.find((job) => job.status === 'approval')
    assert.equal(JSON.parse(task.body).type, 'skill')
    assert.equal(snapshot.notes.length, 0)
    const [id] = await (await request('/files', {})).json()
    assert.equal(await (await request('/download', { id })).text(), 'Review before sharing.')
    assert.equal(trace.length, 3)
    assert.ok(trace.every((r) => !JSON.stringify(r).includes(config.access)))
    const approve = { id: task.id, choice: 'approve' }
    assert.equal((await request('/decision', approve)).status, 200)
    assert.equal((await request('/decision', approve)).status, 400)
    let after
    for (let i = 0; i < 65; i++) {
      after = await state()
      if (after.notes.length) break
      await wait(100)
    }
    assert.equal(after.notes[0]?.name, 'drafts')
    assert.equal(after.jobs.find((j) => j.id === task.id).status, 'done')
    assert.equal(after.usage[0].calls, 3)
    assert.ok(statSync(join(cwd, 'data', 'me', 'assistant.sqlite')).isFile())
    t.diagnostic(
      'Scripted localhost model, real Codex and Rust: 3 model rounds, 1 downloadable draft, 1 procedure saved only after approval. No account or network service used.',
    )
  },
)
