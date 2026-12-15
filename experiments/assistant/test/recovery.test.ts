// What a restart must not lose. Each test builds an assistant on a home with the scripted
// model, does something, drops it (a crash: no stop()) or stops it cleanly, and builds a new
// one on the same home.

import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Assistant } from '../src/assistant.ts'
import * as home from '../src/home.ts'
import { initHome, resolvePaths } from '../src/home.ts'
import { careful, makeHome, until, world, type World } from './support.ts'

const texts = (w: { assistant: Assistant }, role = 'assistant') => w.assistant.store.recentMessages(50).filter((m) => m.role === role).map((m) => m.text)
const never = () => new Promise<string>(() => {})
/** A turn that only ends when it is stopped, as a model call does when the process is told to stop. */
const untilStopped = ({ request }: { request: { signal: AbortSignal } }) => new Promise<string>((_resolve, reject) => request.signal.addEventListener('abort', () => reject(Error('aborted'))))

async function running(w: World) {
  await until(() => w.assistant.working().length === 1 && w.engine.requests.length === 1, 'the turn to start')
}

test('a message sent while a turn was running survives a crash: it is answered after the restart', async () => {
  const first = world(never)
  first.assistant.receive('book a table for two')
  await running(first)
  assert.equal(first.assistant.receive('make it four', 'phone').how, 'steered')
  // The process dies here. A new one starts on the same home.
  const second = world(({ request }) => `answered: ${/Sam says:\n\n(.*)/.exec(request.prompt)?.[1]}`, { paths: first.paths })
  await second.assistant.start({ tickSeconds: 3600 })
  await second.assistant.settle()
  assert.deepEqual(texts(second), ['answered: book a table for two', 'answered: make it four'])
  assert.match(second.prompts()[0]!, /A restart cut this turn off/)
  // It keeps the channel it came by, and it is handed on only once.
  assert.equal(JSON.parse(second.assistant.store.event(2)!.body).channel, 'phone')
  await second.assistant.stop(0)
  const third = world(() => 'x', { paths: first.paths })
  await third.assistant.start({ tickSeconds: 3600 })
  await third.assistant.settle()
  assert.equal(third.engine.requests.length, 0)
  await third.assistant.stop(0)
})

test('a message the turn had already read is not answered a second time when the turn fails; one it never read still is', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const w = world(async (api) => {
    if (/Sam says:\n\nfirst/.test(api.request.prompt)) {
      await gate
      void api.steered // the model reads what was added
      throw Error('the model call failed')
    }
    return 'answered on its own'
  })
  w.assistant.receive('first')
  await until(() => w.engine.requests.length === 1, 'the turn to start')
  assert.equal(w.assistant.receive('read before the failure').how, 'steered')
  release()
  await w.assistant.settle()
  assert.equal(w.engine.requests.length, 1)
  assert.deepEqual(texts(w), [])
  // One that was never read, in a turn that failed, still gets its answer.
  let free!: () => void
  const hold = new Promise<void>((r) => (free = r))
  const u = world(async (api) => {
    if (/Sam says:\n\nfirst/.test(api.request.prompt)) {
      await hold
      throw Error('the model call failed')
    }
    return 'answered on its own'
  })
  u.assistant.receive('first')
  await until(() => u.engine.requests.length === 1, 'the turn to start')
  assert.equal(u.assistant.receive('never read').how, 'steered')
  free()
  await u.assistant.settle()
  assert.deepEqual(texts(u), ['answered on its own'])
  assert.match(u.prompts()[1]!, /Sam says:\n\nnever read/)
})

test('a clean stop is not counted against the work it cut off', async () => {
  const paths = makeHome()
  for (let round = 0; round < 4; round++) {
    const w = world(untilStopped, { paths })
    await w.assistant.start({ tickSeconds: 3600 })
    if (round === 0) w.assistant.receive('long job')
    await running(w)
    await w.assistant.stop(1000)
  }
  const last = world(() => 'Finished the long job.', { paths })
  await last.assistant.start({ tickSeconds: 3600 })
  await last.assistant.settle()
  assert.deepEqual(texts(last), ['Finished the long job.'])
  // It was cut off partway all the same, so the model is told to check before repeating anything.
  assert.match(last.prompts()[0]!, /A restart cut this turn off/)
  assert.deepEqual(texts(last, 'note'), [])
  await last.assistant.stop(0)
})

test('work that takes the process down three times is given up on, and the owner is told what it was', async () => {
  const paths = makeHome()
  const crash = async (first: boolean) => {
    const w = world(never, { paths })
    await w.assistant.start({ tickSeconds: 3600 })
    if (first) w.assistant.receive('convert the big archive')
    await running(w)
    return w
  }
  await crash(true)
  const second = await crash(false) // picked up after the first crash
  assert.deepEqual(texts(second, 'note'), [])
  await crash(false) // and after the second
  const last = world(() => 'x', { paths })
  await last.assistant.start({ tickSeconds: 3600 })
  await last.assistant.settle()
  assert.equal(last.engine.requests.length, 0)
  assert.equal(last.assistant.store.event(1)!.status, 'failed')
  const notes = texts(last, 'note')
  assert.equal(notes.length, 1)
  assert.match(notes[0]!, /gave up/)
  assert.match(notes[0]!, /convert the big archive/)
  await last.assistant.stop(0)
})

test('a yes survives a restart only as long as it would have without one', async () => {
  const first = world(async ({ use }) => ((await use('bash', { command: 'git push origin main' })).ok ? 'Pushed.' : 'I need your yes.'), { policy: careful() })
  first.assistant.receive('push it')
  await first.assistant.settle()
  first.assistant.store.run("UPDATE approvals SET status='approved', decided=? WHERE id=1", first.clock.now())
  // The process dies before the wake for the yes is even queued. Nothing will ever use this yes.
  const second = world(() => 'x', { paths: first.paths })
  await second.assistant.start({ tickSeconds: 3600 })
  assert.equal(second.assistant.store.get<{ status: string }>('SELECT status FROM approvals WHERE id=1')!.status, 'expired')
  await second.assistant.stop(0)
})

test('a file is replaced whole: no half-written file, the same permissions, and a link still points where it did', () => {
  // Looked up here, not imported by name, so the rest of this file runs even where the function is missing.
  const { replaceFile } = home
  const dir = makeHome().workspace
  const file = join(dir, 'MEMORY.md')
  writeFileSync(file, 'old', { mode: 0o640 })
  chmodSync(file, 0o640)
  replaceFile(file, 'new content')
  assert.equal(readFileSync(file, 'utf8'), 'new content')
  assert.equal(statSync(file).mode & 0o777, 0o640)
  // Written through a link, the file the link points at changes and the link stays a link.
  mkdirSync(join(dir, 'real'))
  writeFileSync(join(dir, 'real', 'notes.md'), 'a')
  symlinkSync(join(dir, 'real', 'notes.md'), join(dir, 'notes-link.md'))
  replaceFile(join(dir, 'notes-link.md'), 'b')
  assert.equal(readFileSync(join(dir, 'real', 'notes.md'), 'utf8'), 'b')
  assert.equal(lstatSync(join(dir, 'notes-link.md')).isSymbolicLink(), true)
  // A new file in a folder that does not exist yet.
  replaceFile(join(dir, 'deep', 'er', 'x.md'), 'c')
  assert.equal(readFileSync(join(dir, 'deep', 'er', 'x.md'), 'utf8'), 'c')
  for (const folder of [dir, join(dir, 'real'), join(dir, 'deep', 'er')]) assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith('.tmp')), [])
})

test('a new home keeps its private folder to its owner', () => {
  const paths = resolvePaths(join(makeHome().workspace, 'fresh-home'))
  initHome(paths)
  assert.equal(statSync(paths.private).mode & 0o777, 0o700)
  assert.ok(existsSync(paths.key))
})
