// The owner's side of prepared work: the HTTP routes the dashboard uses, the "/ready" chat
// command, and the "ready" command for the terminal. All three end in the same few functions
// of items.ts, so a button, a chat line and a terminal command cannot behave differently.
//
// Privacy: a chat command's answer is stored in the conversation and sent to the channels, so
// "/ready" shows titles and how each item stands, never a draft. The drafts are read on the
// dashboard and in the terminal, which fetch them and keep nothing.

import { flag, noStrayOptions } from '../cli/args.ts'
import { connect } from '../cli/client.ts'
import { fail, json, misuse, out, paint, prog } from '../cli/io.ts'
import type { Assistant } from '../assistant.ts'
import { localStamp } from '../clock.ts'
import { refuse, type CliCommand, type Command, type RouteHandler } from '../registry.ts'
import { registerWords, say } from '../words.ts'
import { ACTIONS, actOnPrepared, editPrepared, listPrepared, preparedById, preparedCounts, viewOf, type Action, type PreparedRow, type PreparedView, type Result } from './items.ts'

// --- routes --------------------------------------------------------------------------------------------

const answer = (result: Result) => ({ ok: result.ok, text: result.text, item: result.item ? viewOf(result.item) : null })

function idOf(assistant: Assistant, text: string | undefined): number {
  const id = /^\d+$/.test(text ?? '') ? Number(text) : NaN
  if (!preparedById(assistant, id)) throw refuse(404, 'No such item.')
  return id
}

/** GET /api/prepared?status=open|all */
export const listRoute: RouteHandler = ({ assistant, url }) => ({ items: listPrepared(assistant, url.searchParams.get('status') === 'all' ? 'all' : 'open').map(viewOf) })

/** PUT /api/prepared/:id { draft, revision? }: the owner's own text for the draft. */
export const editRoute: RouteHandler = async ({ assistant, params, body }) => {
  const id = idOf(assistant, params.id)
  const input = await body()
  if (typeof input.draft !== 'string') throw refuse(400, 'Give the text as "draft".')
  return answer(editPrepared(assistant, id, input.draft, typeof input.revision === 'number' ? input.revision : undefined))
}

/** POST /api/prepared/:id/:action { note?, less?, revision? } */
export const actRoute: RouteHandler = async ({ assistant, params, body }) => {
  const action = params.action as Action
  if (!ACTIONS.includes(action)) throw refuse(400, `The action is one of: ${ACTIONS.join(', ')}.`)
  const id = idOf(assistant, params.id)
  const input = await body()
  // The revision on the owner's screen: "do it" and "take the update" are refused when the item has moved on since.
  const revision = typeof input.revision === 'number' && Number.isInteger(input.revision) ? input.revision : undefined
  return answer(actOnPrepared(assistant, id, action, { note: typeof input.note === 'string' ? input.note : '', less: input.less === true, ...(revision !== undefined ? { revision } : {}) }))
}

export const snapshot = (assistant: Assistant) => preparedCounts(assistant)

// --- "/ready" in chat ---------------------------------------------------------------------------------

// What "/ready" answers in chat. A words.json changes any of it.
registerWords('ready', {
  line: { text: '#{{id}} [{{kind}}] {{title}}: {{status}}', note: 'One item in the list. {{status}} is done, dismissed, withdrawn, or the "ready" line below.' },
  ready: { text: 'ready ({{facts}})', note: '{{facts}} are the sentences below, joined with commas.' },
  revision: 'revision {{revision}}',
  edited: 'you edited it',
  'update-waiting': 'a newer version is waiting',
  updated: 'updated',
  'none-yet': 'Nothing has been prepared yet.',
  'none-open': 'Nothing is ready for you.',
  footer: 'The drafts are on the dashboard. "/ready done|dismiss|do <number>" closes one.',
  'edit-usage': 'Usage: /ready edit <number> <your text>',
  'unknown-verb': '"/ready {{verb}}" is not something it does. Try: /ready, /ready all, done, dismiss, do, take, keep, edit.',
  'give-number': 'Give the item\'s number: /ready {{verb}} <number>. "/ready" lists them.',
})

/** One item as a chat line: its number, title and how it stands. No draft, no reason, nothing from the source. */
function chatLine(assistant: Assistant, row: PreparedRow): string {
  const word = (short: string, values?: Record<string, string | number>) => say(assistant.paths, `ready.${short}`, values)
  const line = (status: string) => word('line', { id: row.id, kind: row.kind, title: row.title, status })
  if (row.status !== 'ready') return line(row.status)
  const facts = [word('revision', { revision: row.revision })]
  if (row.owner_draft !== null) facts.push(word('edited'))
  if (row.pending_update) facts.push(word('update-waiting'))
  else if (row.revision > 1 && row.seen < row.revision) facts.push(word('updated'))
  return line(word('ready', { facts: facts.join(', ') }))
}

const VERBS: Record<string, Action> = { done: 'done', dismiss: 'dismiss', do: 'do', take: 'take-update', keep: 'keep-mine' }

export const readyCommand: Command = {
  name: 'ready',
  usage: 'ready [all | done <id> | dismiss <id> [less] [why] | do <id> [note] | take <id> | keep <id> | edit <id> <your text>]',
  description: 'What the assistant prepared for you. Mark one handled, dismiss it, have it carried out, or settle a newer version (take it, or keep yours).',
  run: (a, args) => {
    const [verb = '', idText = '', ...rest] = args.split(/\s+/).filter(Boolean)
    const word = (short: string, values?: Record<string, string | number>) => say(a.paths, `ready.${short}`, values)
    if (!verb || verb === 'all') {
      const rows = listPrepared(a, verb === 'all' ? 'all' : 'open')
      if (!rows.length) return word(verb === 'all' ? 'none-yet' : 'none-open')
      return `${rows.map((row) => chatLine(a, row)).join('\n')}\n\n${word('footer')}`
    }
    const id = /^#?\d+$/.test(idText) ? Number(idText.replace('#', '')) : NaN
    if (verb === 'edit') {
      // Everything after the number is the owner's text, line breaks included.
      const text = /^edit\s+#?\d+\s+([\s\S]+)$/.exec(args)?.[1]
      if (!Number.isInteger(id) || !text) return word('edit-usage')
      return editPrepared(a, id, text).text
    }
    const action = VERBS[verb]
    if (!action) return word('unknown-verb', { verb })
    if (!Number.isInteger(id)) return word('give-number', { verb })
    const less = action === 'dismiss' && rest[0] === 'less'
    return actOnPrepared(a, id, action, { less, note: (less ? rest.slice(1) : rest).join(' ') }).text
  },
}

// --- "ready" in the terminal --------------------------------------------------------------------------

const CLI_VERBS: Record<string, Action> = { ...VERBS, seen: 'seen' }

function show(item: PreparedView, tz: string, full: boolean): string {
  const flags = [item.status === 'ready' ? `revision ${item.revision}` : item.status, item.edited ? 'you edited it' : '', item.update ? 'a newer version is waiting' : '', item.outside ? 'from outside content' : ''].filter(Boolean)
  const lines = [`${paint.bold(`#${item.id} ${item.title}`)} ${paint.dim(`[${item.kind}] ${flags.join(', ')}`)}`, `  Why: ${item.why}`]
  if (item.about) lines.push(`  About: ${item.about}`)
  if (item.suggestion) lines.push(`  Suggests: ${item.suggestion.label}${item.suggestion.path ? ` (${item.suggestion.path})` : ''}. ${item.suggestion.reason}`)
  if (item.changeNote && item.revision > 1) lines.push(`  Changed: ${item.changeNote}`)
  if (item.closedReason) lines.push(`  Closed: ${item.closedReason}`)
  if (full) {
    const block = (text: string) => text.split('\n').map((l) => `    ${l}`).join('\n')
    lines.push(`  ${item.edited ? 'Your version' : 'Draft'} (last changed ${localStamp(item.updated, tz)}):`, block(item.draft))
    if (item.update) lines.push(`  A newer version from the assistant: ${item.update.note}`, block(item.update.draft))
  }
  return lines.join('\n')
}

export const readyCli: CliCommand = {
  name: 'ready',
  usage: 'ready [all] | ready show <id> | ready done|dismiss|do|take|keep <id> [note] [--less]',
  summary: 'What the assistant prepared for you: drafts and found documents, ready to use',
  group: 'Talk to it',
  details:
    'Nothing in this list has been sent. "show" prints the draft. "done" says you handled it yourself, "dismiss" says it was not useful (--less: and fewer like it), ' +
    '"do" has the assistant carry it out under your usual rules, so what needs your yes still asks. When you edited a draft and the assistant has a newer version, "take" replaces yours with it and "keep" drops it. ' +
    'To edit a draft, use the dashboard or "/ready edit <id> <text>" in chat.',
  examples: ['ready', 'ready show 3', 'ready done 3', 'ready dismiss 3 --less "too early to draft"', 'ready do 3 "send it after lunch"', 'ready take 3', 'ready --json'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const less = flag(args, 'less')
    const client = connect(paths, args)
    noStrayOptions(args, 'ready')
    const [verb = 'list', id, ...rest] = args
    if (verb === 'list' || verb === 'all' || verb === 'show') {
      const [{ items }, state] = await Promise.all([client.get<{ items: PreparedView[] }>(`api/prepared?status=${verb === 'list' ? 'open' : 'all'}`), client.get<{ timezone: string }>('api/state')])
      if (verb === 'show') {
        const item = items.find((i) => String(i.id) === id)
        if (!item) fail(`There is no prepared item #${id ?? ''}. "${prog()} ready all" lists them.`)
        return asJson ? json(item) : out(show(item, state.timezone, true))
      }
      if (asJson) return json(items)
      return out(items.length ? items.map((item) => show(item, state.timezone, false)).join('\n\n') : verb === 'all' ? 'Nothing has been prepared yet.' : 'Nothing is ready for you.')
    }
    const action = CLI_VERBS[verb]
    if (!action) misuse(`"ready ${verb}" is not something ready does. Try: show, done, dismiss, do, take, keep.`)
    if (!id || !/^\d+$/.test(id)) misuse(`Give the item's number: ${prog()} ready ${verb} <id>. "${prog()} ready" lists them.`)
    const result = await client.post<{ ok: boolean; text: string }>(`api/prepared/${id}/${action}`, { note: rest.join(' ').trim(), less })
    if (asJson) json(result)
    if (!result.ok) fail(asJson ? '' : result.text)
    if (!asJson) out(result.text)
  },
}
