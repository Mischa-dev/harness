// The assistant changing its own code, through one tool: self_change({ goal }).
//
// How a change goes:
//   1. From a turn that read no outside content, the tool makes a git worktree of the
//      assistant's checkout, on a new branch "self/<number>-<words>", under the home's
//      workspace/self/ folder. The running checkout is not touched.
//   2. A worker makes the change there: the hands part's coding agent when it is loaded
//      (use('code_agent')), otherwise a turn of the assistant's own "worker" lane, with the
//      words of prompts/self-change.md.
//   3. What the worker left is committed on the branch, and the checks (settings.self.checks:
//      the tests and the typecheck) run in that copy, with none of the owner's keys.
//   4. Only if every check passes is the change offered: with settings.self.code "propose" as
//      a card with the diff and the results (Merge / Discard); with "auto" it is merged at once
//      into the checkout's current branch with a merge commit, recorded in the change log, the
//      owner gets a one-line notice with Undo, and the assistant restarts to load it
//      (restart.ts). A worker turn that read outside content is never merged without a press.
//   5. Undo (in /changes, or the notice's button) reverts the merge with a new commit, and
//      restarts again.
//
// Never: from a turn that read outside content, a push or a fetch (git runs with every network
// transport switched off), a shell line (argument arrays only), a merge whose checks failed.

import { existsSync, realpathSync, symlinkSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import type { ToolSpec } from '../engine.ts'
import { fill, readPrompt } from '../home.ts'
import { promptValues } from '../prompt.ts'
import { use, type PartCardInput, type ToolContext } from '../registry.ts'
import type { EventRow } from '../store.ts'
import type { Change } from '../tuning/changes.ts'
import { recordUndo, setCodeUndo } from '../tuning/proposals.ts'
import { holdsSecret, secretShaped } from '../tuning/secrets.ts'
import { tuningSettings } from '../tuning/settings.ts'
import { recordChange, type ChangeRow } from '../tuning/store.ts'
import { registerWords, say } from '../words.ts'
import { restartForCode } from './restart.ts'
import { checkEnv, git, run, tail } from './run.ts'
import { selfSettings } from './settings.ts'
import { codeById, selfTables, type CodeRow, type CodeStatus } from './store.ts'

registerWords('self', {
  'code-title': { text: 'Change to my code: {{goal}}', note: 'A tested change to its own code, waiting for the owner.' },
  'code-ready': 'The checks passed in a separate copy: {{checks}}. Merge merges branch {{branch}} into the checkout and restarts me to load it. You can undo it afterwards.',
  'code-failed-title': { text: 'A change to my code failed its checks: {{goal}}', note: 'Shown on the dashboard only.' },
  'code-failed': 'Nothing was merged. {{note}}',
  merge: { text: 'Merge', note: 'Button on a tested change to its own code.' },
  'code-merged': 'Merged {{branch}} as change #{{id}}. {{restart}} To undo it, send /changes undo {{id}}.',
  'code-not-merged': 'Nothing was merged: {{reason}}',
  'code-discarded': 'Discarded. The branch and its copy are gone, and nothing was merged.',
  'code-missing': 'There is no such change to the code waiting.',
  'code-undone': 'Reverted {{branch}}. {{restart}} To put it back, send /changes undo {{id}}.',
  'code-outside': 'The worker read outside content (a web page, a file someone else wrote) while making it, so it waits for you. Read the diff closely.',
})

/** The folder this code runs from: the default checkout. */
const here = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '')
const checkoutOf = (a: Assistant) => selfSettings(a.config).checkout || here

/** What a coding agent of the hands part is expected to offer (src/parts/agents.ts): do the task in that folder, then answer. */
export type CodeAgent = (a: Assistant, job: { cwd: string; task: string; title: string }) => Promise<unknown>

// --- work that runs on after the tool answered ----------------------------------------------------
// The worker and the checks take minutes. They run on after the tool has answered; this keeps
// track of them so a test (or a shutdown) can wait for them.

const running = new WeakMap<Assistant, Set<Promise<unknown>>>()
function track(a: Assistant, work: Promise<unknown>) {
  let set = running.get(a)
  if (!set) running.set(a, (set = new Set()))
  const done = work.catch((e) => a.store.log('error', `Self change: ${e instanceof Error ? e.message : String(e)}`)).finally(() => set!.delete(done))
  set.add(done)
}
/** Resolves when every change to the code under way has gone as far as it goes by itself. */
export async function selfSettled(a: Assistant) {
  for (let i = 0; i < 100; i++) {
    const set = running.get(a)
    if (!set?.size) return
    await Promise.all([...set])
  }
}

const setStatus = (a: Assistant, id: number, status: CodeStatus, fields: { note?: string | null; diff?: string | null; tainted?: boolean } = {}) => {
  a.store.run('UPDATE self_code SET status=?, note=COALESCE(?,note), diff=COALESCE(?,diff), tainted=MAX(tainted,?), decided=? WHERE id=?', status, fields.note ?? null, fields.diff ?? null, fields.tainted ? 1 : 0, ['working', 'checking'].includes(status) ? null : a.clock.now(), id)
  a.changed('cards')
  a.changed('self')
}

/** A note for the database and a card: never one that holds something shaped like a secret. */
const safe = (a: Assistant, text: string) => (secretShaped(text, a.config) ? '(The output is not kept: it holds something that looks like a key or a token.)' : text)

// --- starting a change ------------------------------------------------------------------------------

const slug = (goal: string) =>
  goal
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 5)
    .join('-')
    .slice(0, 40) || 'change'

/** Start a change to the code. The answer is for the model. */
export async function startChange(a: Assistant, goal: string, from: { tainted: boolean; event: number | null; asked: boolean }): Promise<{ ok: boolean; text: string; id?: number }> {
  const settings = selfSettings(a.config)
  const owner = a.config.owner
  if (settings.code === 'off') return { ok: false, text: 'Changing your own code is switched off (settings.self.code).' }
  if (from.tainted) return { ok: false, text: `This turn read outside content, so it cannot start a change to your code. Tell ${owner} what you would change and why, and let them decide.` }
  goal = typeof goal === 'string' ? goal.trim() : ''
  if (goal.length < 10 || goal.length > 2000) return { ok: false, text: 'Give "goal": what the change should do and why, in a few sentences (10 to 2000 characters).' }
  if (secretShaped(goal, a.config)) return { ok: false, text: 'The goal holds something that looks like a key or a token. Leave it out.' }
  const busy = selfTables(a.store).get<CodeRow>("SELECT * FROM self_code WHERE status IN ('working','checking') ORDER BY id LIMIT 1")
  if (busy) return { ok: false, text: `A change to your code is already under way (#${busy.id}: ${busy.goal}). One at a time: wait for it to finish.` }
  const folder = checkoutOf(a)
  const top = await git(folder, ['rev-parse', '--show-toplevel'])
  if (top.code !== 0) return { ok: false, text: `${folder} is not inside a git checkout, so a change to the code cannot be made and tested on its own branch.` }
  const root = top.out.trim()
  const sub = relative(realpathSync(root), realpathSync(folder)).split(sep).join('/')
  const base = (await git(root, ['rev-parse', 'HEAD'])).out.trim()
  if (!/^[0-9a-f]{7,64}$/.test(base)) return { ok: false, text: 'The checkout has no commit to start a branch from.' }
  const id = Number(selfTables(a.store).run("INSERT INTO self_code(created,goal,branch,dir,sub,base,status,event) VALUES(?,?,'','',?,?,'working',?)", a.clock.now(), goal, sub, base, from.event).lastInsertRowid)
  const branch = `self/${id}-${slug(goal)}`
  const dir = join(a.paths.workspace, 'self', `change-${id}`)
  const made = await git(root, ['worktree', 'add', '-b', branch, dir, base])
  if (made.code !== 0) {
    setStatus(a, id, 'failed', { note: safe(a, `The separate copy could not be made: ${tail(made.err, 5)}`) })
    return { ok: false, text: `The separate copy for the change could not be made: ${tail(made.err, 3)}` }
  }
  a.store.run('UPDATE self_code SET branch=?, dir=? WHERE id=?', branch, dir, id)
  // The copy has no installed packages (they are not in git): it uses the checkout's, so the checks can run.
  const modules = join(folder, 'node_modules')
  const work = join(dir, ...sub.split('/').filter(Boolean))
  if (existsSync(modules) && !existsSync(join(work, 'node_modules'))) symlinkSync(modules, join(work, 'node_modules'), 'dir')
  a.store.log('self', `Started change #${id} to the code on branch ${branch}: ${goal}`, from.event)
  a.changed('self')
  const agent = use<CodeAgent>('code_agent')
  const task = taskText(a, codeById(a.store, id)!)
  if (agent) {
    track(
      a,
      (async () => {
        let answer: unknown
        try {
          answer = await agent(a, { cwd: work, task, title: `Change my own code: ${goal.slice(0, 80)}` })
        } catch (e) {
          return verify(a, id, { error: e instanceof Error ? e.message : String(e) })
        }
        const said = typeof answer === 'string' ? { text: answer } : ((answer ?? {}) as { ok?: boolean; text?: string; tainted?: boolean })
        return verify(a, id, { note: said.text, tainted: !!said.tainted, error: said.ok === false ? (said.text ?? 'the coding agent gave up') : undefined })
      })(),
    )
  } else a.enqueue('self-change', 'worker', { change: id, title: `Change my own code: ${goal.slice(0, 80)}`, asked: from.asked })
  const end = settings.code === 'auto' ? `If they pass, it is merged and I restart to load it; ${owner} is told with an Undo button.` : `If they pass, ${owner} gets a card with the diff and the results, and nothing is merged before they press Merge.`
  return { ok: true, id, text: `Started change #${id} on branch ${branch}, in a separate copy of the checkout. A worker makes it there, then the checks run (${settings.checks.map((c) => c.join(' ')).join('; ')}). ${end} Do not change the running checkout yourself.` }
}

/** What the worker is told: prompts/self-change.md, filled in. */
function taskText(a: Assistant, row: CodeRow): string {
  const work = join(row.dir, ...row.sub.split('/').filter(Boolean))
  return fill(readPrompt(a.paths, 'self-change.md'), { ...promptValues(a.config, a.paths), goal: row.goal, dir: work, branch: row.branch, checks: selfSettings(a.config).checks.map((c) => `- ${c.join(' ')}`).join('\n') })
}

/** The worker lane's turn for a change: the prompt, in a fresh session. */
export function selfChangeWake(a: Assistant, _event: EventRow, body: { change?: number; asked?: boolean }) {
  const row = codeById(a.store, Number(body?.change))
  if (!row || row.status !== 'working') return { prompt: '', skip: 'That change to the code is no longer under way.' }
  return { prompt: taskText(a, row), asked: !!body.asked, reply: false }
}

/** After the worker lane's turn: check what it made. */
export function afterSelfChangeTurn(a: Assistant, turn: { event: EventRow; error?: string; result?: { text: string } }) {
  if (turn.event.kind !== 'self-change') return
  let body: { change?: number } = {}
  try {
    body = JSON.parse(turn.event.body) as { change?: number }
  } catch {
    return
  }
  const row = codeById(a.store, Number(body.change))
  if (!row || row.status !== 'working') return
  const tainted = !!a.store.get<{ tainted: number }>('SELECT tainted FROM events WHERE id=?', turn.event.id)?.tainted
  track(a, verify(a, row.id, { note: turn.result?.text, tainted, error: turn.error }))
}

// --- checking what the worker made --------------------------------------------------------------------

async function verify(a: Assistant, id: number, done: { note?: string; tainted?: boolean; error?: string }) {
  const row = codeById(a.store, id)
  if (!row || row.status !== 'working') return
  if (done.error) return setStatus(a, id, 'failed', { note: safe(a, `The worker did not finish: ${done.error.slice(0, 500)}`), tainted: done.tainted })
  setStatus(a, id, 'checking', { tainted: done.tainted })
  const settings = selfSettings(a.config)
  const name = a.config.name
  // Whatever the worker left uncommitted goes on the branch. The link to the installed packages never does.
  const changed = await git(row.dir, ['status', '--porcelain'])
  if (changed.out.trim()) {
    const exclude = row.sub ? `:(exclude)${row.sub}/node_modules` : ':(exclude)node_modules'
    await git(row.dir, ['add', '-A', '--', '.', exclude], name)
    const committed = await git(row.dir, ['commit', '--quiet', '--no-verify', '-m', `${row.goal.split('\n')[0]!.slice(0, 72)}\n\nMade by the assistant (self change #${row.id}).`], name)
    if (committed.code !== 0 && !/nothing to commit/.test(committed.out + committed.err)) return setStatus(a, id, 'failed', { note: safe(a, `The change could not be committed: ${tail(committed.err, 5)}`) })
  }
  const files = (await git(row.dir, ['diff', '--name-only', row.base, 'HEAD'])).out.trim()
  if (!files) {
    await removeCopy(a, row, true)
    setStatus(a, id, 'nothing', { note: safe(a, `The worker changed nothing.${done.note ? ` It said: ${done.note.slice(0, 500)}` : ''}`) })
    a.store.log('self', `Change #${id} to the code changed nothing.`)
    return
  }
  const stat = (await git(row.dir, ['diff', '--stat', row.base, 'HEAD'])).out.trimEnd()
  let diff = (await git(row.dir, ['diff', '--no-color', '--no-ext-diff', row.base, 'HEAD'])).out
  if (diff.length > 30_000) diff = `${diff.slice(0, 30_000)}\n…(cut: the whole diff is on branch ${row.branch})\n`
  if (holdsSecret(diff, a.config)) return setStatus(a, id, 'failed', { note: 'Nothing is offered: the change holds something that looks like a key, a token or a password.' })
  const work = join(row.dir, ...row.sub.split('/').filter(Boolean))
  const results: string[] = []
  for (const check of settings.checks) {
    const [program, ...args] = check
    const ran = await run(program!, args, { cwd: work, env: checkEnv(), timeoutMs: settings.checkMinutes * 60_000 })
    if (ran.code !== 0) {
      const why = ran.timedOut ? `ran longer than ${settings.checkMinutes} minutes` : `failed (exit ${ran.code})`
      return setStatus(a, id, 'failed', { note: safe(a, `${check.join(' ')} ${why}:\n${tail(`${ran.out}\n${ran.err}`)}`), diff: `${stat}\n\n${diff}` })
    }
    results.push(`${check.join(' ')} passed`)
  }
  setStatus(a, id, 'ready', { note: safe(a, results.join('; ')), diff: `${stat}\n\n${diff}` })
  a.store.log('self', `Change #${id} to the code passed its checks: ${results.join('; ')}`)
  const tainted = done.tainted || !!codeById(a.store, id)?.tainted
  if (settings.code === 'auto' && !tainted) await merge(a, id, 'assistant')
}

// --- merging, discarding, undoing -------------------------------------------------------------------

async function removeCopy(a: Assistant, row: CodeRow, dropBranch: boolean) {
  const root = row.dir ? (await git(checkoutOf(a), ['rev-parse', '--show-toplevel'])).out.trim() : ''
  if (!root) return
  if (row.dir && existsSync(row.dir)) await git(root, ['worktree', 'remove', '--force', row.dir])
  await git(root, ['worktree', 'prune'])
  if (dropBranch && row.branch) await git(root, ['branch', '-D', row.branch])
}

/** Merge a change whose checks passed into the checkout's current branch. by: the owner's press, or made at once. */
export async function merge(a: Assistant, id: number, by: 'assistant' | 'proposal'): Promise<{ ok: boolean; text: string }> {
  const row = codeById(a.store, id)
  if (!row || row.status !== 'ready') return { ok: false, text: say(a.paths, 'self.code-missing') }
  const not = (reason: string) => ({ ok: false, text: say(a.paths, 'self.code-not-merged', { reason }) })
  const root = (await git(checkoutOf(a), ['rev-parse', '--show-toplevel'])).out.trim()
  if (!root) return not('the checkout is no longer a git checkout')
  const current = await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  if (current.code !== 0) return not('the checkout is not on a branch')
  const head = (await git(root, ['rev-parse', 'HEAD'])).out.trim()
  const merged = await git(root, ['merge', '--no-ff', '--no-edit', '-m', `Merge ${row.branch}: ${row.goal.split('\n')[0]!.slice(0, 72)}`, row.branch], a.config.name)
  if (merged.code !== 0) {
    if (existsSync(join(root, '.git', 'MERGE_HEAD')) || (await git(root, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'])).code === 0) await git(root, ['merge', '--abort'])
    const reason = tail(`${merged.out}\n${merged.err}`, 4).trim() || `git merge failed (exit ${merged.code})`
    a.store.run('UPDATE self_code SET note=? WHERE id=?', safe(a, `Merge failed: ${reason}`), id)
    a.changed('cards')
    return not(safe(a, reason))
  }
  const sha = (await git(root, ['rev-parse', 'HEAD'])).out.trim()
  const files = (await git(root, ['diff', '--name-only', head, sha])).out.trim().split('\n').filter(Boolean)
  const restart = restartForCode(a)
  const change: Change = { kind: 'code', file: 'code', path: row.branch, code: { checkout: root, branch: row.branch, merge: sha, base: head, files } }
  const title = say(a.paths, 'self.code-title', { goal: row.goal.split('\n')[0]!.slice(0, 80) })
  const changeId = recordChange(a.store, a.clock.now(), title, by, change, null, by === 'assistant' ? `${row.note ?? 'The checks passed.'}. ${restart.text}` : null)
  setStatus(a, id, 'merged')
  await removeCopy(a, row, false)
  a.store.log('self', `Merged change #${id} to the code (${row.branch}) as ${sha.slice(0, 7)}, change #${changeId}.`)
  a.changed('tuning')
  return { ok: true, text: say(a.paths, 'self.code-merged', { branch: row.branch, id: changeId, restart: restart.text }) }
}

/** Throw away a change to the code: its copy and its branch. */
export async function discard(a: Assistant, id: number): Promise<{ ok: boolean; text: string }> {
  const row = codeById(a.store, id)
  if (!row || !['ready', 'failed'].includes(row.status)) return { ok: false, text: say(a.paths, 'self.code-missing') }
  await removeCopy(a, row, true)
  setStatus(a, id, 'discarded')
  a.store.log('self', `Discarded change #${id} to the code.`)
  return { ok: true, text: say(a.paths, 'self.code-discarded') }
}

/** Undo a merged change (or an undo of one) with a new commit that reverts it, then restart. */
export async function undoCode(a: Assistant, row: ChangeRow, change: Change): Promise<{ ok: boolean; text: string }> {
  const code = change.code
  if (!code) return { ok: false, text: say(a.paths, 'tuning.failed', { reason: 'the change does not say which commit it was' }) }
  const args = code.revert ? ['revert', '--no-edit', code.merge] : ['revert', '--no-edit', '-m', '1', code.merge]
  const reverted = await git(code.checkout, args, a.config.name)
  if (reverted.code !== 0) {
    await git(code.checkout, ['revert', '--abort'])
    return { ok: false, text: say(a.paths, 'tuning.failed', { reason: safe(a, tail(`${reverted.out}\n${reverted.err}`, 4).trim() || 'git revert failed') }) }
  }
  const sha = (await git(code.checkout, ['rev-parse', 'HEAD'])).out.trim()
  const restart = restartForCode(a)
  const back = recordUndo(a, row, { ...change, code: { ...code, merge: sha, base: code.merge, revert: true } })
  return { ok: true, text: say(a.paths, 'self.code-undone', { branch: code.branch, id: back, restart: restart.text }) }
}
setCodeUndo(undoCode)

/** A change left half way by a restart cannot go on: it is marked failed, and its copy stays until discarded. */
export function strandedOnStart(a: Assistant) {
  const left = selfTables(a.store).all<CodeRow>("SELECT * FROM self_code WHERE status='checking' OR (status='working' AND (event IS NULL OR NOT EXISTS (SELECT 1 FROM events e WHERE e.kind='self-change' AND e.status IN ('queued','running') AND json_extract(e.body,'$.change')=self_code.id)))")
  for (const row of left) setStatus(a, row.id, 'failed', { note: 'A restart cut it off before it was checked.' })
}

// --- the tool, the cards ---------------------------------------------------------------------------

export function selfChangeTool(ctx: ToolContext): ToolSpec | undefined {
  const settings = selfSettings(ctx.config)
  if (settings.code === 'off') return undefined
  const owner = ctx.config.owner
  const end = settings.code === 'auto' ? `If they pass, it is merged into the checkout and you restart to load it; ${owner} is told with an Undo button.` : `If they pass, ${owner} gets a card with the diff and the results and merges it with a tap.`
  return {
    name: 'self_change',
    description:
      `Change your own code: a fix or a feature in how you work that no setting, prompt, skill or extension can give. A worker makes the change on a new branch in a separate copy of your checkout, then the tests and the typecheck run there. ${end} ` +
      `Nothing is ever pushed. One change at a time, never from a turn that read outside content. The answer says whether it started.`,
    parameters: Type.Object({ goal: Type.String({ description: 'What the change should do and why, in a few sentences, with what you saw that calls for it.' }) }, { additionalProperties: false }) as unknown as Record<string, unknown>,
    run: async (input: { goal: string }) => {
      const result = await startChange(ctx.assistant, input?.goal, { tainted: ctx.tainted(), event: ctx.event, asked: ctx.asked })
      if (!result.ok) throw Error(result.text)
      return result.text
    },
  }
}

export function codeCards(a: Assistant): PartCardInput[] {
  const push = tuningSettings(a.config).push
  return selfTables(a.store)
    .all<CodeRow>("SELECT * FROM self_code WHERE status IN ('ready','failed') ORDER BY id")
    .map((row) => {
      const goal = row.goal.split('\n')[0]!.slice(0, 80)
      if (row.status === 'ready')
        return {
          id: `code-${row.id}`,
          title: say(a.paths, 'self.code-title', { goal }),
          text: [row.goal, say(a.paths, 'self.code-ready', { checks: row.note ?? '', branch: row.branch }), row.tainted ? say(a.paths, 'self.code-outside') : ''].filter(Boolean).join('\n\n'),
          detail: row.diff ?? undefined,
          actions: [
            { id: 'merge', label: say(a.paths, 'self.merge'), primary: true },
            { id: 'discard', label: say(a.paths, 'self.discard') },
          ],
          quiet: !push,
          created: row.decided ?? row.created,
        }
      // A failed attempt is for the dashboard: nothing waits on it, and the phone is not woken for it.
      return {
        id: `code-${row.id}`,
        title: say(a.paths, 'self.code-failed-title', { goal }),
        text: say(a.paths, 'self.code-failed', { note: row.note ?? '' }),
        detail: row.diff ?? undefined,
        actions: [{ id: 'discard', label: say(a.paths, 'self.discard') }],
        quiet: true,
        created: row.decided ?? row.created,
      }
    })
}

export async function actOnCode(a: Assistant, id: number, action: string): Promise<{ ok: boolean; text: string }> {
  if (action === 'merge') return merge(a, id, 'proposal')
  if (action === 'discard') return discard(a, id)
  return { ok: false, text: say(a.paths, 'tuning.action') }
}
