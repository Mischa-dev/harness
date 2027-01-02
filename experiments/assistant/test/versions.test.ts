// History: changes to the files that shape the assistant are recorded with who and why, can be
// read back, restored and undone, never include secrets, and nothing from outside reaches git
// as an option. These tests run the real git program in throwaway homes.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import type { Assistant } from '../src/assistant.ts'
import type { Paths } from '../src/home.ts'
import { findRoute, Refusal } from '../src/registry.ts'
import { begin, entries, gitDir, snapshot } from '../src/parts/versions.ts'
import { world, type Settings, type World } from './support.ts'

const ON: Settings = { memory: { history: true } }

/** Ask the history directly, the way a person with a terminal would. */
const raw = (paths: Paths, ...args: string[]) =>
  execFileSync('git', ['--git-dir', gitDir(paths), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })

const put = (w: World, path: string, text: string) => {
  const file = join(w.paths.root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const read = (w: World, path: string) => readFileSync(join(w.paths.root, path), 'utf8')

/** A model that does what the message says: "write <path> <text>" writes a file, "delete <path>" removes one. */
function scribe(config: Settings = ON): World {
  const w: World = world(({ request }) => {
    const said = /Sam says:\n\n([\s\S]*)/.exec(request.prompt)?.[1] ?? ''
    for (const line of said.split('\n')) {
      const write = /^write (\S+) (.*)$/.exec(line)
      if (write) put(w, write[1]!, write[2]! + '\n')
      const remove = /^delete (\S+)$/.exec(line)
      if (remove) rmSync(join(w.paths.root, remove[1]!))
    }
    return 'ok'
  }, { config })
  return w
}

const ask = async (w: World, text: string) => {
  w.assistant.receive(text)
  await w.assistant.settle()
}

/** Call a route's handler as the server would, without a server. */
async function call(assistant: Assistant, method: string, path: string, body: Record<string, unknown> = {}): Promise<{ status: number; data: any }> {
  const url = new URL(path, 'http://assistant.test')
  const found = findRoute(method, url.pathname)
  assert.ok(found, `no route for ${method} ${url.pathname}`)
  try {
    return { status: 200, data: await found.route.handler({ assistant, url, params: found.params, body: async () => body, req: {} as never, res: {} as never }) }
  } catch (e) {
    if (e instanceof Refusal) return { status: e.status, data: { error: e.message } }
    throw e
  }
}

async function waitFor(check: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 500; i++) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw Error(`Timed out waiting for ${what}`)
}

/** Send a chat command and wait for its answer, which arrives as a note in the conversation. */
async function command(w: World, text: string): Promise<string> {
  const last = w.assistant.store.recentMessages(1).at(-1)?.id ?? 0
  w.assistant.receive(text)
  const answer = () => w.assistant.store.all<{ text: string }>("SELECT text FROM messages WHERE id>? AND role='note' ORDER BY id", last)[0]
  await waitFor(async () => !!answer(), `the answer to ${text}`)
  return answer()!.text
}

const messages = async (w: World) => (await entries(w.assistant, { limit: 100 })).map((e) => e.message)

// --- snapshots ---

test('a turn that changes a memory file leaves a snapshot that says who and why, and a turn that changes nothing leaves none', async () => {
  const w = scribe()
  await begin(w.assistant)
  await ask(w, 'write state/MEMORY.md The boat is in the shed.\nwrite state/notes/boat.md Antifouling in spring.')
  await ask(w, 'just chatting, nothing to write down')
  w.assistant.runRoutine('heartbeat')
  await w.assistant.settle()

  const list = await entries(w.assistant)
  assert.deepEqual(list.map((e) => [e.message, e.by]), [
    ['chat #1 (chat lane): write state/MEMORY.md The boat is in the shed.', 'assistant'],
    ['first snapshot', 'start'],
  ])
  assert.deepEqual(list[0]!.files, [
    { path: 'state/MEMORY.md', added: 1, removed: 3 },
    { path: 'state/notes/boat.md', added: 1, removed: 0 },
  ])
  assert.match(list[0]!.id, /^[0-9a-f]{40}$/)
  // The time is the assistant's clock, to the second.
  assert.equal(list[0]!.at, Math.floor(w.clock.now() / 1000) * 1000)
  assert.match(raw(w.paths, 'log', '-1', '--format=%B'), /\n\nBy: assistant\nLane: chat\nEvent: chat #1\n/)
  // The first snapshot holds the kept files as the home was made.
  assert.deepEqual(list[1]!.files.map((f) => f.path).sort(), ['SOUL.md', 'config.json', 'policy.json', 'state/MEMORY.md', 'state/USER.md'])

  // The home itself did not become a repository.
  assert.equal(existsSync(join(w.paths.root, '.git')), false)
  assert.ok(existsSync(join(w.paths.private, 'history.git', 'HEAD')))
})

test('changes nobody\'s turn made are recorded as edited by hand: on a tick, before the next turn, and after a save in the dashboard', async () => {
  const w = scribe({ ...ON, settings: { history: { everySeconds: 30 } } })
  await begin(w.assistant)
  w.assistant.tick()

  put(w, 'state/USER.md', 'Sam likes short answers.\n')
  w.clock.advance(10_000)
  w.assistant.tick() // too soon: not looked at yet
  await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(await messages(w), ['first snapshot'])
  w.clock.advance(30_000)
  w.assistant.tick()
  await waitFor(async () => (await messages(w)).length === 2, 'the tick snapshot')
  w.assistant.tick()
  w.clock.advance(60_000)
  w.assistant.tick()

  // An edit made just before a turn is not blamed on the turn.
  put(w, 'prompts/heartbeat.md', 'Look at the watchlist.\n')
  await ask(w, 'write state/notes/a.md From the turn.')

  // The dashboard's editor announces a save.
  put(w, 'SOUL.md', '# Who you are\nKind.\n')
  w.assistant.changed('files')
  await waitFor(async () => (await messages(w)).length === 5, 'the snapshot after a save')

  const list = await entries(w.assistant)
  assert.deepEqual(list.map((e) => [e.message, e.by, e.files.map((f) => f.path).join(' ')]), [
    ['edited by hand', 'owner', 'SOUL.md'],
    ['chat #1 (chat lane): write state/notes/a.md From the turn.', 'assistant', 'state/notes/a.md'],
    ['edited by hand', 'owner', 'prompts/heartbeat.md'],
    ['edited by hand', 'owner', 'state/USER.md'],
    ['first snapshot', 'start', 'SOUL.md config.json policy.json state/MEMORY.md state/USER.md'],
  ])

  // After a restart, what changed in between is recorded before anything else.
  put(w, 'areas/boat.md', 'Keep her afloat.\n')
  const again = world(() => 'ok', { paths: w.paths })
  await begin(again.assistant)
  assert.deepEqual((await entries(again.assistant, { limit: 1 })).map((e) => [e.message, e.files[0]!.path]), [['changed while the assistant was not running', 'areas/boat.md']])
  assert.equal(await begin(again.assistant), undefined) // nothing changed: no empty snapshot
})

// --- looking, restoring, undoing ---

test('a snapshot can be read as a diff and as a file, and one file can be restored without rewriting history', async () => {
  const w = scribe()
  await begin(w.assistant)
  await ask(w, 'write state/MEMORY.md Version one.\nwrite state/notes/keep.md Untouched.')
  await ask(w, 'write state/MEMORY.md Version two.\nwrite state/notes/new.md Made later.')
  const [second, first] = await entries(w.assistant)

  const listed = await call(w.assistant, 'GET', '/api/history?path=state/MEMORY.md&limit=2')
  assert.equal(listed.data.available, true)
  assert.deepEqual(listed.data.entries.map((e: { id: string }) => e.id), [second!.id, first!.id])
  assert.deepEqual(Object.keys(listed.data.entries[0]).sort(), ['at', 'by', 'files', 'id', 'message'])
  assert.deepEqual(listed.data.entries[0].files, [{ path: 'state/MEMORY.md', added: 1, removed: 1 }])
  assert.deepEqual((await call(w.assistant, 'GET', '/api/history?path=state/notes')).data.entries.map((e: { files: { path: string }[] }) => e.files.map((f) => f.path).join(' ')), ['state/notes/new.md', 'state/notes/keep.md'])

  const diff = (await call(w.assistant, 'GET', `/api/history/diff?id=${second!.id}`)).data.diff as string
  assert.match(diff, /--- a\/state\/MEMORY\.md\n\+\+\+ b\/state\/MEMORY\.md\n@@ .*\n-Version one\.\n\+Version two\./)
  assert.match(diff, /\+Made later\./)
  const one = (await call(w.assistant, 'GET', `/api/history/diff?id=${second!.id.slice(0, 10)}&path=state/notes/new.md`)).data.diff as string
  assert.match(one, /\+Made later\./)
  assert.doesNotMatch(one, /Version/)

  assert.deepEqual((await call(w.assistant, 'GET', `/api/history/file?id=${first!.id}&path=state/MEMORY.md`)).data, { text: 'Version one.\n' })
  assert.equal((await call(w.assistant, 'GET', `/api/history/file?id=${first!.id}&path=state/notes/new.md`)).status, 404)
  assert.equal((await call(w.assistant, 'GET', `/api/history/file?id=${'0'.repeat(40)}&path=state/MEMORY.md`)).status, 404)

  // Restore one file. What was there is not lost: the restore is a new snapshot on top.
  chmodSync(join(w.paths.state, 'MEMORY.md'), 0o600)
  const restored = await call(w.assistant, 'POST', '/api/history/restore', { id: first!.id, path: 'state/MEMORY.md' })
  assert.equal(restored.status, 200)
  assert.deepEqual([restored.data.restored, restored.data.removed, restored.data.path], [true, false, 'state/MEMORY.md'])
  assert.equal(read(w, 'state/MEMORY.md'), 'Version one.\n')
  assert.equal(read(w, 'state/notes/new.md'), 'Made later.\n')
  assert.equal(statSync(join(w.paths.state, 'MEMORY.md')).mode & 0o777, 0o600)
  const after = await entries(w.assistant)
  assert.equal(after[0]!.id, restored.data.id)
  assert.deepEqual([after[0]!.message, after[0]!.by], [`restored state/MEMORY.md to how it was in ${first!.id.slice(0, 7)}`, 'restore'])
  assert.deepEqual(after.slice(1).map((e) => e.id), [second!.id, first!.id, after.at(-1)!.id])
  assert.deepEqual((await call(w.assistant, 'GET', `/api/history/file?id=${second!.id}&path=state/MEMORY.md`)).data, { text: 'Version two.\n' })

  // A file that did not exist in that snapshot is removed by restoring it, and that too is a snapshot.
  const gone = await call(w.assistant, 'POST', '/api/history/restore', { id: first!.id, path: 'state/notes/new.md' })
  assert.equal(gone.data.removed, true)
  assert.equal(existsSync(join(w.paths.state, 'notes', 'new.md')), false)
  assert.equal((await call(w.assistant, 'POST', '/api/history/restore', { id: first!.id, path: 'state/notes/never.md' })).status, 404)
  assert.equal((await entries(w.assistant)).length, 5)
})

test('/undo takes back the assistant\'s latest change, leaves later edits alone, and steps further back when asked again', async () => {
  const w = scribe()
  await begin(w.assistant)
  await ask(w, 'write state/MEMORY.md First fact.')
  await ask(w, 'write state/MEMORY.md Wrong fact.\nwrite state/notes/wrong.md A mistake.\nwrite state/USER.md Sam hates tea.')
  // Sam then fixes one of those files by hand, and edits another file altogether.
  put(w, 'state/USER.md', 'Sam loves tea.\n')
  put(w, 'SOUL.md', 'Edited by Sam.\n')

  assert.match(await command(w, '/undo'), /^Undid [0-9a-f]{7} \(chat #2 \(chat lane\): write state\/MEMORY\.md Wrong fact\.\)\. Put back: state\/MEMORY\.md\. Removed \(new in that snapshot\): state\/notes\/wrong\.md\. Left alone, because it has changed again since: state\/USER\.md\.$/)
  assert.equal(read(w, 'state/MEMORY.md'), 'First fact.\n')
  assert.equal(existsSync(join(w.paths.state, 'notes', 'wrong.md')), false)
  assert.equal(read(w, 'state/USER.md'), 'Sam loves tea.\n')
  assert.equal(read(w, 'SOUL.md'), 'Edited by Sam.\n')
  const list = await entries(w.assistant)
  assert.deepEqual(list.slice(0, 3).map((e) => [e.by, e.message.replace(/[0-9a-f]{7}/, 'ID')]), [
    ['undo', 'undid ID: chat #2 (chat lane): write state/MEMORY.md Wrong fact.'],
    ['owner', 'edited by hand'],
    ['assistant', 'chat #2 (chat lane): write state/MEMORY.md Wrong fact.'],
  ])
  assert.equal(list.length, 5) // nothing was rewritten: the undone snapshot is still there

  // Again: the one before. Again: nothing is left that the assistant made.
  const second = await call(w.assistant, 'POST', '/api/history/undo')
  assert.deepEqual([second.data.undone.message, second.data.restored, second.data.removed, second.data.skipped], ['chat #1 (chat lane): write state/MEMORY.md First fact.', ['state/MEMORY.md'], [], []])
  assert.match(read(w, 'state/MEMORY.md'), /^# Memory/)
  const third = await call(w.assistant, 'POST', '/api/history/undo')
  assert.equal(third.status, 409)
  assert.match(third.data.error, /no snapshot made by the assistant/)
  assert.match(await command(w, '/undo'), /no snapshot made by the assistant/)

  assert.match(await command(w, '/history 2'), /^[0-9a-f]{7} {2}Mon 2026-12-14 10:00 {2}undid [0-9a-f]{7}: chat #1 \(chat lane\): write state\/MEMORY\.md First fact\.\n {3}state\/MEMORY\.md \+3 -1\n[0-9a-f]{7} {2}Mon 2026-12-14 10:00 {2}undid/)
})

test('/undo never takes back the owner\'s edit of the rules or the settings made while a turn ran (security finding 8)', async () => {
  const w = scribe()
  await begin(w.assistant)
  // While the turn runs, Sam adds a deny rule and changes a setting in the dashboard. The scribe writes those
  // files directly, the way the dashboard does: no tool of the model's can write them.
  const rules = JSON.parse(read(w, 'policy.json')) as Record<string, unknown>
  const denied = JSON.stringify({ ...rules, deny: ['Bash(curl *)'] })
  const settings = JSON.stringify({ ...JSON.parse(read(w, 'config.json')), initiative: 1 })
  await ask(w, `write state/MEMORY.md A wrong fact.\nwrite policy.json ${denied}\nwrite config.json ${settings}`)
  const list = await entries(w.assistant)
  // The owner's files are a snapshot of their own, as the owner's; the turn's holds only its own work.
  assert.deepEqual(list.slice(0, 2).map((e) => [e.by, e.files.map((f) => f.path)]), [
    ['assistant', ['state/MEMORY.md']],
    ['owner', ['config.json', 'policy.json']],
  ])
  assert.match(list[1]!.message, /^settings or rules changed while chat #1 ran/)
  const undone = await call(w.assistant, 'POST', '/api/history/undo')
  assert.equal(undone.status, 200, JSON.stringify(undone.data))
  assert.deepEqual(undone.data.restored, ['state/MEMORY.md'])
  assert.ok((JSON.parse(read(w, 'policy.json')).deny as string[]).includes('Bash(curl *)'), 'the deny rule Sam added is still there')
  assert.equal(JSON.parse(read(w, 'config.json')).initiative, 1)
})

test('/undo leaves the rules and the settings alone in a snapshot that holds them from before the fix', async () => {
  const w = scribe()
  await begin(w.assistant)
  const rules = JSON.parse(read(w, 'policy.json')) as Record<string, unknown>
  put(w, 'policy.json', JSON.stringify({ ...rules, deny: ['Bash(curl *)'] }) + '\n')
  put(w, 'state/MEMORY.md', 'A wrong fact.\n')
  // An old snapshot, as one turn's: both files in it.
  await snapshot(w.assistant, { subject: 'chat #9 (chat lane): an old turn', by: 'assistant' })
  const text = await command(w, '/undo')
  assert.match(text, /Put back: state\/MEMORY\.md\./)
  assert.match(text, /Left alone, because only you change them \(changes the assistant made to its settings and rules are undone with \/changes\): policy\.json\./)
  assert.ok((JSON.parse(read(w, 'policy.json')).deny as string[]).includes('Bash(curl *)'))
})

// --- what is never kept ---

test('secrets and private files never enter the history, whatever the ignore files say', async () => {
  const w = scribe({ ...ON, settings: { history: { maxFileKb: 2 } } })
  put(w, 'config.local.json', '{"port": 7451, "note": "SECRET-LOCAL"}')
  put(w, 'private/token.txt', 'SECRET-PRIVATE')
  put(w, 'workspace/draft.md', 'SECRET-WORKSPACE')
  put(w, 'extensions/mine.ts', '// SECRET-EXTENSION')
  put(w, 'state/.env', 'KEY=SECRET-ENV')
  put(w, 'state/notes/server.pem', 'SECRET-PEM')
  put(w, 'state/notes/cache.db', 'SECRET-DB')
  put(w, 'state/notes/config.local.json', 'SECRET-NESTED')
  put(w, 'state/notes/.hidden/x.md', 'SECRET-HIDDEN')
  put(w, 'state/notes/big.md', 'SECRET-BIG '.repeat(400))
  put(w, 'state/notes/fine.md', 'Kept.\n')
  put(w, 'stray.md', 'SECRET-STRAY')
  // Ignore files that try to pull the private things back in change nothing: the list of files is made in code.
  put(w, '.gitignore', '!/private/\n!config.local.json\n!/workspace/\n!.env\n!*.pem\n')
  put(w, 'state/.gitignore', '!.env\n!*.pem\n!*.db\n')
  symlinkSync(w.paths.private, join(w.paths.state, 'notes', 'door'))
  await begin(w.assistant)
  await ask(w, 'write state/notes/more.md More.')
  put(w, 'state/notes/fine.md', 'Kept, and changed.\n')
  await snapshot(w.assistant)

  assert.deepEqual(raw(w.paths, 'ls-tree', '-r', '--name-only', 'HEAD').trim().split('\n'), ['SOUL.md', 'config.json', 'policy.json', 'state/MEMORY.md', 'state/USER.md', 'state/notes/fine.md', 'state/notes/more.md'])
  // Not in any snapshot, and not lying around in the history's storage either.
  assert.doesNotMatch(raw(w.paths, 'log', '--all', '-p') + raw(w.paths, 'cat-file', '--batch-all-objects', '--batch'), /SECRET/)
  assert.equal(raw(w.paths, 'cat-file', '--batch-all-objects', '--batch').includes(readFileSync(w.paths.key, 'utf8').trim()), false) // the dashboard key

  // A kept file that grows past the size limit drops out, and says so as a removal.
  put(w, 'state/notes/fine.md', 'x'.repeat(5000))
  await snapshot(w.assistant)
  assert.deepEqual((await entries(w.assistant, { limit: 1 }))[0]!.files, [{ path: 'state/notes/fine.md', added: 0, removed: 1 }])

  // A repository the owner keeps in the home is not touched: nothing was added to it.
  execFileSync('git', ['init', '-q', w.paths.root], { env: { PATH: process.env.PATH ?? '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
  put(w, 'state/notes/later.md', 'Later.\n')
  await snapshot(w.assistant)
  assert.equal(existsSync(join(w.paths.root, '.git', 'index')), false)
  assert.equal((await entries(w.assistant, { limit: 1 }))[0]!.files[0]!.path, 'state/notes/later.md')
})

test('the owner\'s git settings, hooks and signing do not apply to the history', async () => {
  const fake = mkdtempSync(join(tmpdir(), 'assistant-test-githome-'))
  const marker = join(fake, 'hook-ran')
  mkdirSync(join(fake, 'hooks'))
  writeFileSync(join(fake, 'hooks', 'pre-commit'), `#!/bin/sh\ntouch ${marker}\nexit 1\n`, { mode: 0o755 })
  writeFileSync(join(fake, 'hooks', 'post-commit'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
  writeFileSync(join(fake, '.gitconfig'), `[user]\n\tname = The Owner\n\temail = owner@example.com\n[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = ${join(fake, 'no-such-gpg')}\n[core]\n\thooksPath = ${join(fake, 'hooks')}\n\tfsmonitor = touch ${marker}\n`)
  const saved = { HOME: process.env.HOME, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_DIR: process.env.GIT_DIR, GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME }
  Object.assign(process.env, { HOME: fake, GIT_CONFIG_GLOBAL: join(fake, '.gitconfig'), GIT_DIR: join(fake, 'elsewhere.git'), GIT_AUTHOR_NAME: 'Someone Else' })
  try {
    const w = scribe()
    await begin(w.assistant)
    await ask(w, 'write state/MEMORY.md Signed by nobody.')
    assert.equal((await entries(w.assistant)).length, 2)
    assert.equal(raw(w.paths, 'log', '-1', '--format=%an <%ae> / %cn <%ce> / %G?').trim(), 'Nyx <assistant@localhost> / Nyx <assistant@localhost> / N')
    assert.equal(existsSync(marker), false)
    assert.equal(existsSync(join(fake, 'elsewhere.git')), false)
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

// --- nothing from outside becomes a git option ---

test('ids and paths are checked before git sees them', async () => {
  const w = scribe()
  await begin(w.assistant)
  await ask(w, 'write state/notes/a.md One.')
  await ask(w, 'write state/notes/sub/b.md Two.')
  const [latest] = await entries(w.assistant)
  const id = latest!.id
  const before = raw(w.paths, 'rev-parse', 'HEAD')
  const target = join(w.paths.workspace, 'pwned')

  for (const bad of [`--output=${target}`, '-n1', '--help', 'HEAD', 'main', 'HEAD~1', 'abc', 'zzzzzzzz', `${id} --all`, `${id};touch ${target}`, `--upload-pack=touch ${target}`, '']) {
    assert.equal((await call(w.assistant, 'GET', `/api/history/diff?id=${encodeURIComponent(bad)}`)).status, 400, `diff id ${bad}`)
    assert.equal((await call(w.assistant, 'GET', `/api/history/file?id=${encodeURIComponent(bad)}&path=state/notes/a.md`)).status, 400, `file id ${bad}`)
    assert.equal((await call(w.assistant, 'POST', '/api/history/restore', { id: bad, path: 'state/notes/a.md' })).status, 400, `restore id ${bad}`)
  }
  const paths = [
    `--output=${target}`, '-x', '--help', '../private/key', 'private/key', 'private/state.db', '/etc/passwd', 'state/../private/key', 'state/../../x', ':(glob)state/**', ':!state',
    'config.local.json', 'state/.env', 'state/notes/x.pem', 'state\\notes\\a.md', 'workspace/a.txt', 'extensions/x.ts', 'state/a\nb', 'state//x', './state/notes/a.md', 'state/./notes/a.md', 'history.git/config', 'stray.md', '',
  ]
  for (const bad of paths) {
    assert.equal((await call(w.assistant, 'GET', `/api/history/file?id=${id}&path=${encodeURIComponent(bad)}`)).status, 400, `file path ${bad}`)
    assert.equal((await call(w.assistant, 'POST', '/api/history/restore', { id, path: bad })).status, 400, `restore path ${bad}`)
    if (bad) assert.equal((await call(w.assistant, 'GET', `/api/history?path=${encodeURIComponent(bad)}`)).status, 400, `history path ${bad}`)
    if (bad) assert.equal((await call(w.assistant, 'GET', `/api/history/diff?id=${id}&path=${encodeURIComponent(bad)}`)).status, 400, `diff path ${bad}`)
  }
  for (const notText of [7, null, ['state/notes/a.md'], { path: 'x' }]) assert.equal((await call(w.assistant, 'POST', '/api/history/restore', { id, path: notText })).status, 400)
  // A folder is fine to list, and not a thing to read or restore.
  assert.equal((await call(w.assistant, 'GET', '/api/history?path=state/notes/')).data.entries.length, 2)
  assert.equal((await call(w.assistant, 'GET', `/api/history/file?id=${id}&path=state`)).status, 400)
  assert.equal((await call(w.assistant, 'GET', `/api/history/file?id=${id}&path=state/notes`)).status, 404)
  assert.equal((await call(w.assistant, 'POST', '/api/history/restore', { id, path: 'state/notes' })).status, 400)
  // A star is a character in a file name here, not a pattern.
  assert.deepEqual((await call(w.assistant, 'GET', '/api/history?path=state/*')).data.entries, [])
  assert.equal((await call(w.assistant, 'GET', `/api/history/diff?id=${id}&path=state/notes/*`)).data.diff, '')

  // Restoring never writes through a link, even one put where a kept folder used to be.
  const outside = mkdtempSync(join(tmpdir(), 'assistant-test-outside-'))
  rmSync(join(w.paths.state, 'notes', 'sub'), { recursive: true })
  symlinkSync(outside, join(w.paths.state, 'notes', 'sub'))
  assert.equal((await call(w.assistant, 'POST', '/api/history/restore', { id, path: 'state/notes/sub/b.md' })).status, 409)
  assert.equal(existsSync(join(outside, 'b.md')), false)

  // What was asked becomes the snapshot's message as it is, even when it looks like options.
  const count = (await entries(w.assistant, { limit: 100 })).length
  await ask(w, `--amend --author=evil -F ${target}\nwrite state/notes/c.md Three.`)
  const made = await entries(w.assistant, { limit: 100 })
  assert.equal(made.length, count + 1)
  assert.match(made[0]!.message, /^chat #3 \(chat lane\): --amend --author=evil -F \//)
  assert.equal(raw(w.paths, 'log', '-1', '--format=%an').trim(), 'Nyx')

  // None of it changed the history or the disk.
  assert.equal(existsSync(target), false)
  // Two snapshots were added on purpose: the folder that became a link (its file dropped out), and the last message.
  assert.equal(raw(w.paths, 'rev-parse', 'HEAD~2'), before)
  assert.deepEqual((await entries(w.assistant, { limit: 2 })).map((e) => e.files), [[{ path: 'state/notes/c.md', added: 1, removed: 0 }], [{ path: 'state/notes/sub/b.md', added: 0, removed: 1 }]])
})

// --- off ---

test('with history off nothing is recorded and the routes say so', async () => {
  const w = scribe({ memory: { history: false } })
  assert.equal(await begin(w.assistant), undefined)
  await ask(w, 'write state/MEMORY.md Not recorded.')
  w.clock.advance(120_000)
  w.assistant.tick()
  w.assistant.changed('files')
  assert.equal(await snapshot(w.assistant), undefined)
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(existsSync(gitDir(w.paths)), false)
  const listed = await call(w.assistant, 'GET', '/api/history')
  assert.deepEqual([listed.data.available, listed.data.entries], [false, []])
  assert.match(listed.data.reason, /switched off/)
  for (const [method, path] of [['GET', `/api/history/diff?id=${'a'.repeat(40)}`], ['GET', `/api/history/file?id=${'a'.repeat(40)}&path=state/MEMORY.md`], ['POST', '/api/history/undo']] as const)
    assert.equal((await call(w.assistant, method, path)).status, 409, path)
  assert.equal((await call(w.assistant, 'POST', '/api/history/restore', { id: 'a'.repeat(40), path: 'state/MEMORY.md' })).status, 409)
  assert.match(await command(w, '/undo'), /switched off/)
  assert.match(await command(w, '/history'), /switched off/)

  // Switched on later, it starts from there.
  writeFileSync(w.paths.config, JSON.stringify({ name: 'Nyx', owner: 'Sam', timezone: 'America/Denver', memory: { history: true } }))
  w.assistant.reload()
  await begin(w.assistant)
  assert.deepEqual(await messages(w), ['first snapshot'])
})

test('without git the feature turns itself off, says so once, and turns still work', async () => {
  const w = scribe({ ...ON, settings: { history: { git: join(tmpdir(), 'no-such-git-program') } } })
  assert.equal(await begin(w.assistant), undefined)
  await ask(w, 'write state/MEMORY.md Still written.')
  await ask(w, 'write state/MEMORY.md And again.')
  for (let i = 0; i < 3; i++) {
    put(w, 'state/USER.md', `Edit ${i}\n`)
    w.clock.advance(120_000)
    w.assistant.tick()
    await new Promise((r) => setTimeout(r, 20))
  }
  assert.equal(read(w, 'state/MEMORY.md'), 'And again.\n')
  assert.deepEqual(w.assistant.store.recentMessages(10).filter((m) => m.role === 'assistant').map((m) => m.text), ['ok', 'ok'])
  const listed = await call(w.assistant, 'GET', '/api/history')
  assert.deepEqual([listed.data.available, listed.data.entries], [false, []])
  assert.match(listed.data.reason, /git program .* could not be run/)
  const lines = w.assistant.store.activity(200).filter((a) => /History/.test(a.text))
  assert.deepEqual(lines.map((a) => a.kind), ['history'])
  assert.match(lines[0]!.text, /^History is off: the git program/)
  assert.equal(w.assistant.store.activity(200).filter((a) => a.kind === 'error').length, 0)
  assert.equal(existsSync(gitDir(w.paths)), false)
})

test('"listed" sets how many changes /history shows, and a words file changes what /history and /undo say', async () => {
  const w = scribe({ memory: { history: true }, settings: { history: { listed: 2 } } } as Settings)
  await begin(w.assistant)
  for (const n of [1, 2, 3]) await ask(w, `write state/notes/n${n}.md Note ${n}.`)
  const shown = await command(w, '/history')
  assert.equal(shown.split('\n').filter((line) => /^[0-9a-f]{7} {2}/.test(line)).length, 2)
  assert.equal((await command(w, '/history 3')).split('\n').filter((line) => /^[0-9a-f]{7} {2}/.test(line)).length, 3)

  const off = scribe({ memory: { history: false } })
  writeFileSync(join(off.paths.root, 'words.json'), JSON.stringify({ 'history.off': 'Geschiedenis staat uit.' }))
  assert.equal(await command(off, '/undo'), 'Geschiedenis staat uit.')
})
