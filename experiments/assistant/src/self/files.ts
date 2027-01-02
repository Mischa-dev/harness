// The assistant changing its own files: its prompts (the home's copies), the home's presets,
// its skills (state/skills) and its extensions (the home's extensions/ folder), through one
// tool, self_edit.
//
// Every change is a whole file, written or removed, and recorded in the change log
// (src/tuning/store.ts) with the text before and after, so /changes lists it and Undo puts
// the old text back while the file is still as the change left it. With settings.self.files
// "auto" a change is made at once and the owner gets a one-line notice with Undo; with "ask"
// it waits on a card for their Apply.
//
// The walls, in code:
//   - never from a turn that read outside content (the tool refuses)
//   - only inside the four places, by a plain relative path: no "..", no hidden names, no
//     links followed, only text files of the kinds each place holds
//   - nothing shaped like a secret, before or after (src/tuning/secrets.ts)
//   - a preset.json cannot set what a proposal can never touch (where it listens, models and
//     keys, tool servers, these settings, tuning's own), and a change to a preset's rules or
//     spending limits that loosens them waits for the owner's tap unless
//     settings.tuning.applyLoosening is "auto"
//   - a preset in use must still load: if the settings or the rules no longer pass their
//     check after the write, the old file is put back and the change is refused
//
// To let it change another kind of file: add a place to PLACES (src/tuning/changes.ts), a
// folder for it in placeDir, and the names it may hold in pathProblem below.

import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import { ConfigError, loadConfig, loadPolicy } from '../config.ts'
import type { ToolSpec } from '../engine.ts'
import type { PartCardInput, ToolContext } from '../registry.ts'
import { configLooser, describeChange, getIn, inverse, leaves, offLimits, PLACES, placeDir, policyLooser, same, stillAsLeft, writeChange, writeInverse, type Change, type Place } from '../tuning/changes.ts'
import { startOfToday } from '../tuning/proposals.ts'
import { holdsSecret } from '../tuning/secrets.ts'
import { tuningSettings } from '../tuning/settings.ts'
import { recordChange, tables } from '../tuning/store.ts'
import { markSeen } from '../tuning/watch.ts'
import { registerWords, say } from '../words.ts'
import { selfSettings } from './settings.ts'
import { openPending, pendingById, selfTables, type PendingRow } from './store.ts'

registerWords('self', {
  apply: { text: 'Apply', note: 'Button on a change to one of its own files that waits for the owner.' },
  discard: { text: 'Discard', note: 'Button on a change to one of its own files, or to its code, that waits for the owner.' },
  'edit-waits': 'Nothing changes unless you press Apply, and you can undo it afterwards.',
  'edit-loosens': 'This waits for you because it {{why}}.',
  'edit-applied': 'Done: {{title}}. To undo it, send /changes undo {{id}}.',
  'edit-discarded': 'Discarded. Nothing was changed.',
  'edit-moved': 'Nothing was changed: {{file}} has changed since this was proposed.',
  'edit-failed': 'Nothing was changed: {{reason}}',
  'edit-missing': 'There is no such change waiting.',
  'edit-already': 'Already answered.',
})

export type EditInput = { place: Place; path: string; text?: string; remove?: boolean; title: string; why: string }
export type PlannedEdit = { ok: true; change: Change; waits?: string } | { ok: false; why: string }

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/
const PRESET = /^[a-z0-9][a-z0-9-]{0,40}$/
/** The starting texts of memory and character are not prompts in this sense. */
const NOT_PROMPTS = new Set(['SOUL.md', 'USER.md', 'MEMORY.md'])
const MAX = 200_000

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** What is wrong with a path inside a place, or undefined when it may be written. */
export function pathProblem(place: Place, path: string): string | undefined {
  const parts = path.split('/')
  if (!path || path.length > 300 || parts.some((p) => !SEGMENT.test(p) || p.includes('..'))) return 'Give "path" as a plain relative path inside the place, such as "heartbeat.md" or "my-preset/preset.json": no "..", nothing hidden, no leading "/".'
  const [first = '', ...rest] = parts
  switch (place) {
    case 'prompts':
      if (parts.length !== 1 || !first.endsWith('.md')) return 'A prompt is one file name ending in ".md", such as "heartbeat.md".'
      if (NOT_PROMPTS.has(first)) return `${first} is not a prompt: memory and character are written with the memory tools.`
      return undefined
    case 'presets': {
      if (!PRESET.test(first) || !rest.length) return 'A preset file is "<preset name>/<file>", such as "evenings/preset.json"; the name is lowercase letters, digits and "-".'
      const inner = rest.join('/')
      if (['preset.json', 'SOUL.md', 'words.json'].includes(inner)) return undefined
      if (rest.length === 2 && rest[0] === 'prompts' && rest[1]!.endsWith('.md')) return undefined
      if (rest.length === 3 && rest[0] === 'skills' && /\.(md|txt)$/.test(rest[2]!)) return undefined
      return 'A preset holds preset.json, SOUL.md, words.json, prompts/<name>.md and skills/<skill>/<file>.md.'
    }
    case 'skills':
      if (parts.length < 2 || parts.length > 3 || !/\.(md|txt|json)$/.test(parts.at(-1)!)) return 'A skill file is "<skill>/SKILL.md", or another .md, .txt or .json file in the skill\'s folder.'
      return undefined
    case 'extensions':
      if (parts.length !== 1 || !/\.(ts|mjs|js|json|md)$/.test(first)) return 'An extension is one file in the extensions folder, ending in .ts, .mjs or .js (or .json or .md beside it).'
      return undefined
  }
}

/** The leaves of two partial settings objects that differ, as a partial object of the new values (taken-away ones as null). */
function changedPart(before: Record<string, unknown>, after: Record<string, unknown>): { partial: Record<string, unknown>; keys: string[][] } {
  const keys = new Map<string, string[]>()
  for (const [key] of [...leaves([], before), ...leaves([], after)]) if (key.length) keys.set(JSON.stringify(key), key)
  const partial: Record<string, unknown> = {}
  const changed: string[][] = []
  for (const key of keys.values()) {
    const was = getIn(before, key)
    const is = getIn(after, key)
    if (was.had === is.had && same(was.value, is.value)) continue
    changed.push(key)
    let at = partial
    for (const k of key.slice(0, -1)) at = (isObject(at[k]) ? at[k] : (at[k] = {})) as Record<string, unknown>
    at[key.at(-1)!] = is.had ? is.value : null
  }
  return { partial, keys: changed }
}

/** For a preset.json: what it may never set (refused), and whether it loosens the rules (it waits). */
function presetProblem(a: Assistant, beforeText: string | undefined, afterText: string | undefined): { refuse?: string; waits?: string } {
  const parse = (text: string | undefined) => {
    if (text === undefined) return {}
    const value = JSON.parse(text) as unknown
    return isObject(value) ? value : undefined
  }
  let before: Record<string, unknown> | undefined
  let after: Record<string, unknown> | undefined
  try {
    before = parse(beforeText) ?? {}
    after = parse(afterText)
  } catch (e) {
    return { refuse: `preset.json is not valid JSON: ${e instanceof Error ? e.message : String(e)}` }
  }
  if (!after) return { refuse: 'preset.json must be a JSON object: { "description", "extends", "config", "policy" }.' }
  const config = (v: unknown) => (isObject(v) ? v : {})
  if ('presets' in config(after.config)) return { refuse: 'A preset cannot name presets in its config: use "extends".' }
  const { partial, keys } = changedPart(config(before.config), config(after.config))
  for (const key of keys) {
    const off = key[0] === 'routines' ? undefined : offLimits(key)
    if (off) return { refuse: `A preset you write cannot change "${key.join('.')}": ${off}` }
  }
  const waits = policyLooser(config(before.policy), config(after.policy)) ?? configLooser(a.config, partial)
  return waits ? { waits } : {}
}

/** Work out one change to a file of its own. Changes nothing. */
export function planEdit(a: Assistant, input: EditInput): PlannedEdit {
  const no = (why: string): PlannedEdit => ({ ok: false, why })
  if (!input || typeof input !== 'object') return no('Give the change as an object.')
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 120) return no(`Give "title": what changes, in a few plain words ${a.config.owner} will understand, under 120 characters.`)
  if (typeof input.why !== 'string' || !input.why.trim() || input.why.length > 800) return no('Give "why": one or two sentences on what makes this worth it, under 800 characters.')
  if (!(PLACES as readonly string[]).includes(input.place)) return no(`"place" is one of: ${PLACES.join(', ')}.`)
  const path = typeof input.path === 'string' ? input.path.trim() : ''
  const bad = pathProblem(input.place, path)
  if (bad) return no(bad)
  const file = join(placeDir(a.paths, input.place), ...path.split('/'))
  // Nothing is followed through a link: a link in one of these folders could lead anywhere.
  let dir = placeDir(a.paths, input.place)
  for (const part of path.split('/')) {
    dir = join(dir, part)
    const stat = lstatSync(dir, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink()) return no(`${input.place}/${path} goes through a link, which is never followed.`)
    if (stat && dir !== file && !stat.isDirectory()) return no(`${input.place}/${path} cannot be written: part of the path is a file.`)
  }
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (stat?.isDirectory()) return no(`${input.place}/${path} is a folder.`)
  const had = !!stat
  const before = had ? readFileSync(file, 'utf8') : undefined
  const remove = input.remove === true
  if (remove && !had) return no(`${input.place}/${path} is not there, so there is nothing to remove.`)
  if (!remove) {
    if (typeof input.text !== 'string' || !input.text.trim()) return no('Give "text": the whole new file, or "remove": true to remove it.')
    if (input.text.length > MAX) return no(`That file is longer than ${MAX} characters.`)
    if (before === input.text) return no(`That is what ${input.place}/${path} already holds. Nothing would change.`)
    if (path.endsWith('.json'))
      try {
        if (!isObject(JSON.parse(input.text))) return no(`${path} must hold a JSON object.`)
      } catch (e) {
        return no(`${path} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`)
      }
  }
  if (holdsSecret({ title: input.title, why: input.why, text: input.text }, a.config)) return no('This change holds something that looks like a key, a token or a password. Your files never hold one: name an environment variable instead, and leave the value to the owner.')
  if (holdsSecret(before, a.config)) return no(`${input.place}/${path} holds something that looks like a key, a token or a password, so its old text cannot be kept in the change log. ${a.config.owner} can change it by hand.`)
  let waits: string | undefined
  if (input.place === 'presets' && path.endsWith('/preset.json')) {
    const found = presetProblem(a, before, remove ? undefined : input.text)
    if (found.refuse) return no(found.refuse)
    waits = found.waits
  }
  const rel = `${input.place}/${path}`
  return { ok: true, waits, change: { kind: 'file', file: rel, place: input.place, path, had, fileBefore: before, hadAfter: !remove, fileAfter: remove ? undefined : input.text } }
}

/** Whether the settings and the rules still load. A preset in use may have broken either. */
function stillLoads(a: Assistant): string | undefined {
  try {
    loadConfig(a.paths, undefined, { modes: a.modesOn().map((m) => m.name) })
    loadPolicy(a.paths)
    return undefined
  } catch (e) {
    return e instanceof ConfigError ? e.problems.slice(0, 3).join('; ') : e instanceof Error ? e.message : String(e)
  }
}

/** Write a planned change and record it. Returns the change's number, or the problems (nothing is left changed then). */
export function applyEdit(a: Assistant, change: Change, by: 'assistant' | 'proposal', title: string, why: string, event: number | null): { id?: number; problems: string[] } {
  let problems: string[]
  try {
    problems = writeChange(a.paths, change)
  } catch (e) {
    problems = [e instanceof Error ? e.message : String(e)]
  }
  if (problems.length) return { problems }
  if (change.place === 'presets') {
    const broken = stillLoads(a)
    if (broken) {
      writeInverse(a.paths, change)
      a.reload()
      return { problems: [`with it the settings would not load: ${broken}`] }
    }
  }
  const id = recordChange(a.store, a.clock.now(), title, by, change, null, by === 'assistant' ? why : null)
  markSeen(a)
  a.reload()
  a.store.log('self', `${by === 'assistant' ? 'Changed' : 'Applied'} ${change.file}: ${title} (change #${id})`, event)
  a.changed('files')
  a.changed('tuning')
  a.changed('cards')
  return { id, problems: [] }
}

/** Changes to its own files made or waiting today, for settings.self.editsPerDay. */
function editsToday(a: Assistant): number {
  const since = startOfToday(a)
  const made = tables(a.store).get<{ n: number }>("SELECT COUNT(*) n FROM tuning_changes WHERE at>=? AND by!='you' AND json_extract(change,'$.kind')='file'", since)!.n
  const waiting = selfTables(a.store).get<{ n: number }>('SELECT COUNT(*) n FROM self_pending WHERE created>=?', since)!.n
  return made + waiting
}

/** Make a change to one of its own files, or put it on a card. The answer is for the model. */
export function selfEdit(a: Assistant, input: EditInput, from: { tainted: boolean; event: number | null }): { ok: boolean; text: string; change?: number; pending?: number } {
  const settings = selfSettings(a.config)
  if (settings.files === 'off') return { ok: false, text: 'Changing your own files is switched off (settings.self.files).' }
  if (from.tainted) return { ok: false, text: `This turn read outside content, so it cannot change your own prompts, presets, skills or extensions. Tell ${a.config.owner} what you would change and why, and let them decide.` }
  const today = editsToday(a)
  if (today >= settings.editsPerDay) return { ok: false, text: `${today} changes to your own files were made or proposed today, which is the most for a day (settings.self.editsPerDay). If this one still holds tomorrow, make it then.` }
  const plan = planEdit(a, input)
  if (!plan.ok) return { ok: false, text: plan.why }
  const title = input.title.trim()
  const why = input.why.trim()
  const loosening = plan.waits && tuningSettings(a.config).applyLoosening !== 'auto'
  if (settings.files === 'auto' && !loosening) {
    const made = applyEdit(a, plan.change, 'assistant', title, why, from.event)
    if (!made.id) return { ok: false, text: `Nothing was changed: ${made.problems.join('; ')}` }
    const later = plan.change.place === 'extensions' ? ' An extension is loaded when the assistant starts, so it takes effect at the next start.' : ''
    return { ok: true, change: made.id, text: `Changed ${plan.change.file} as change #${made.id}. ${a.config.owner} was told in one line, with an Undo button.${later} Do not make the same change again.` }
  }
  const id = Number(
    selfTables(a.store).run('INSERT INTO self_pending(created,title,why,change,waits,event) VALUES(?,?,?,?,?,?)', a.clock.now(), title, why, JSON.stringify(plan.change), plan.waits ?? null, from.event).lastInsertRowid,
  )
  a.store.log('self', `Proposed a change to ${plan.change.file}: ${title}`, from.event)
  a.changed('cards')
  const because = plan.waits && settings.files === 'auto' ? ` It waits because it ${plan.waits.replace(/^it /, '')} (settings.tuning.applyLoosening).` : ''
  return { ok: true, pending: id, text: `The change to ${plan.change.file} is in front of ${a.config.owner} as a card with the exact before and after. Nothing changes unless they press Apply.${because} Do not make it some other way.` }
}

// --- the tool -----------------------------------------------------------------------------------

export function selfEditTool(ctx: ToolContext): ToolSpec | undefined {
  const settings = selfSettings(ctx.config)
  if (settings.files === 'off') return undefined
  const owner = ctx.config.owner
  const how =
    settings.files === 'auto'
      ? `The change is made at once and recorded; ${owner} is told in one line with an Undo button.`
      : `The change waits on a card for ${owner}'s Apply.`
  return {
    name: 'self_edit',
    description:
      `Change one of your own files: a prompt (your copy of it), a preset of your home, a skill, or an extension. Give the whole new file, or remove one. ${how} ` +
      `Settings, rules, routines and which presets you use are changed with propose_change, not here. Never from a turn that read outside content. The answer says what happened.`,
    parameters: Type.Object(
      {
        place: Type.Union(PLACES.map((p) => Type.Literal(p)), { description: 'prompts: your copies of your prompts. presets: your home\'s presets. skills: your skills (state/skills). extensions: code loaded when you start.' }),
        path: Type.String({ description: 'The file inside the place: "heartbeat.md", "evenings/preset.json", "invoices/SKILL.md", "my-tool.ts".' }),
        text: Type.Optional(Type.String({ description: 'The whole new text of the file.' })),
        remove: Type.Optional(Type.Boolean({ description: 'true: remove the file instead.' })),
        title: Type.String({ description: `What changes, in a few plain words ${owner} understands.` }),
        why: Type.String({ description: 'One or two sentences: what you saw that makes this worth it.' }),
      },
      { additionalProperties: false },
    ) as unknown as Record<string, unknown>,
    run: (input: EditInput) => {
      const result = selfEdit(ctx.assistant, input, { tainted: ctx.tainted(), event: ctx.event })
      if (!result.ok) throw Error(result.text)
      return result.text
    },
  }
}

// --- the cards of changes that wait -------------------------------------------------------------

export function pendingCards(a: Assistant): PartCardInput[] {
  const { push } = tuningSettings(a.config)
  return openPending(a.store).map((row) => ({
    id: `edit-${row.id}`,
    title: row.title,
    text: [row.why, row.waits ? say(a.paths, 'self.edit-loosens', { why: row.waits.replace(/^it /, '') }) : '', say(a.paths, 'self.edit-waits')].filter(Boolean).join('\n\n'),
    detail: describeChange(JSON.parse(row.change) as Change, a.paths),
    actions: [
      { id: 'apply', label: say(a.paths, 'self.apply'), primary: true },
      { id: 'discard', label: say(a.paths, 'self.discard') },
    ],
    quiet: !push,
    created: row.created,
  }))
}

const settle = (a: Assistant, row: PendingRow, status: PendingRow['status']) => {
  a.store.run('UPDATE self_pending SET status=?, decided=? WHERE id=?', status, a.clock.now(), row.id)
  a.changed('cards')
}

/** The owner pressed Apply or Discard on a change to one of its files. */
export function actOnPending(a: Assistant, id: number, action: string): { ok: boolean; text: string } {
  const row = pendingById(a.store, id)
  if (!row) return { ok: false, text: say(a.paths, 'self.edit-missing') }
  if (row.status !== 'open') return { ok: false, text: say(a.paths, 'self.edit-already') }
  if (action === 'discard') {
    settle(a, row, 'discarded')
    a.store.log('self', `Discarded: ${row.title}`)
    return { ok: true, text: say(a.paths, 'self.edit-discarded') }
  }
  if (action !== 'apply') return { ok: false, text: say(a.paths, 'tuning.action') }
  const change = JSON.parse(row.change) as Change
  // The file must still be as it was when the card went up, or the owner would apply something they did not see.
  if (!stillAsLeft(a.paths, inverse(change)).still) {
    settle(a, row, 'withdrawn')
    return { ok: false, text: say(a.paths, 'self.edit-moved', { file: change.file }) }
  }
  const made = applyEdit(a, change, 'proposal', row.title, row.why, row.event)
  if (!made.id) {
    settle(a, row, 'withdrawn')
    return { ok: false, text: say(a.paths, 'self.edit-failed', { reason: made.problems.join('; ') }) }
  }
  settle(a, row, 'applied')
  return { ok: true, text: say(a.paths, 'self.edit-applied', { title: row.title, id: made.id }) }
}
