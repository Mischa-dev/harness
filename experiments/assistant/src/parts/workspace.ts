// The assistant inside Agent Workspace, as a connected module. Workspace draws what this file
// answers with its own pieces (panels of blocks, format aw-panel/1), in its own style, on the
// phone and the desktop alike. Nothing of the assistant is built into Workspace: it knows a
// module's manifest, its panels' ids and titles, and the blocks they answer, and nothing else.
// docs/workspace.md is the owner's guide.
//
// How it fits together:
//   - GET  /aw/manifest.json   the manifest (agent-workspace-module/1): the panels and where to ask
//                              for them. An admin of the workspace pastes its address under
//                              Settings, Modules, Connect a module.
//   - POST /aw/install         Workspace sends a one-time code here once the module is installed.
//                              The code is traded at the workspace's own address (and only there:
//                              settings.workspace.url) for the secret Workspace signs its requests
//                              with. That secret is kept in the home's private folder.
//   - POST /aw/panels/<id>     Workspace asks for a panel, or says a button was pressed or a form
//                              sent, signed with that secret (Standard Webhooks). The answer is
//                              the panel to draw next.
// Each panel is built from what the dashboard's own routes answer (/api/state, /api/did,
// /api/prepared, ...), called in this process, and each button calls the route the dashboard's
// button calls. A part that is not loaded leaves its panel out.
//
// Who sees it: Workspace shows a panel to anyone who may read the space it is in, and says who is
// looking (viewer.account). This file shows the assistant only to the accounts listed in
// settings.workspace.owners; anyone else sees one line that says how to be added. Put the
// module's tabs in your personal space.
//
// To change it:
//   - what a view shows: its function under "the panels" below
//   - a new view: a builder in PANELS, and it is in the manifest at once
//   - who may pass the door: moduleDoor(), the only place that decides
// State: the install (module, workspace, account ids) in kv workspace:install; the signing secret
// in <home>/private/workspace-module.json (mode 600). Nothing secret is ever drawn in a panel.

import { createHmac, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { Type } from 'typebox'
import type { Assistant } from '../assistant.ts'
import type { Config } from '../config.ts'
import { findRoute, refuse, registerConfigCheck, registerRoute, registerSettings, settingsOf, type RouteContext } from '../registry.ts'
import { useModuleDoor, type HookPass } from '../server.ts'

// --- settings ---------------------------------------------------------------------------------------

export type WorkspaceSettings = {
  enabled: boolean
  /** The workspace's own address, such as https://workspace.example.com. The install code is traded there and nowhere else. */
  url: string
  /** Where the workspace reaches this assistant, such as https://assistant.example.com (a tunnel or a proxy in front of it). */
  publicUrl: string
  /** The Workspace accounts that see the assistant in its panels. */
  owners: string[]
  /** The module's key in the workspace, publisher.module. */
  key: string
}

const DEFAULTS: WorkspaceSettings = { enabled: false, url: '', publicUrl: '', owners: [], key: 'assistant.personal' }

registerSettings('workspace', {
  description: 'The assistant as a module of an Agent Workspace: its views drawn there as panels. docs/workspace.md explains each setting.',
  schema: Type.Object(
    {
      enabled: Type.Optional(Type.Boolean({ description: 'Answer the /aw/ routes. Off: they need the dashboard key like everything else.' })),
      url: Type.Optional(Type.String({ description: "The workspace's address, such as https://workspace.example.com." })),
      publicUrl: Type.Optional(Type.String({ description: 'Where the workspace reaches this assistant, such as https://assistant.example.com.' })),
      owners: Type.Optional(Type.Array(Type.String({ maxLength: 80 }), { description: 'Workspace account ids that see the assistant in its panels.' })),
      key: Type.Optional(Type.String({ pattern: '^[a-z0-9-]+\\.[a-z0-9-]+$', description: "The module's key, publisher.module." })),
    },
    { additionalProperties: false },
  ) as unknown as Record<string, unknown>,
  defaults: DEFAULTS as unknown as Record<string, unknown>,
})

export const workspaceOf = (config: Config): WorkspaceSettings => settingsOf<WorkspaceSettings>(config, 'workspace')

const origin = (text: string): string | undefined => {
  try {
    const url = new URL(text)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : undefined
  } catch {
    return undefined
  }
}

registerConfigCheck((config) => {
  const s = workspaceOf(config)
  if (!s.enabled) return []
  const problems: string[] = []
  if (!origin(s.url)) problems.push('workspace.url: the workspace\'s address, starting with https://')
  if (!origin(s.publicUrl)) problems.push('workspace.publicUrl: where the workspace reaches this assistant, starting with https://')
  if (!s.owners.length) problems.push('workspace.owners: nobody sees the assistant in the workspace until an account id is listed here')
  return problems
})

// --- the install: what the workspace gave this assistant ---------------------------------------------

type Install = { moduleId: string; workspaceId: string; accountId: string }
type Kept = Install & { outboundSigningSecret: string }

const secretFile = (assistant: Assistant) => join(assistant.paths.private, 'workspace-module.json')

function kept(assistant: Assistant): Kept | undefined {
  const file = secretFile(assistant)
  if (!existsSync(file)) return undefined
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Partial<Kept>
    return value.moduleId && value.outboundSigningSecret ? (value as Kept) : undefined
  } catch {
    return undefined
  }
}

function keep(assistant: Assistant, value: Kept) {
  const file = secretFile(assistant)
  writeFileSync(file, JSON.stringify(value), { mode: 0o600 })
  chmodSync(file, 0o600)
  const { moduleId, workspaceId, accountId } = value
  assistant.store.setKv('workspace:install', JSON.stringify({ moduleId, workspaceId, accountId, at: assistant.clock.now() }))
}

// --- the door ---------------------------------------------------------------------------------------

/** How far a signature's time may be from now, as Workspace allows for what it is sent. */
const TOLERANCE_SECONDS = 5 * 60
const MAX_BODY = 64 * 1024
const header = (req: IncomingMessage, name: string) => {
  const value = req.headers[name]
  return typeof value === 'string' ? value : undefined
}

/** Standard Webhooks: `v1,` and the base64 HMAC-SHA256 of `{id}.{timestamp}.{body}`, keyed by the secret after `whsec_`. */
export function signature(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`
}

/** Whether a request is the workspace's: signed with the secret it gave, within five minutes of now. */
export async function signedByWorkspace(assistant: Assistant, req: IncomingMessage, pass: HookPass): Promise<boolean> {
  const secret = kept(assistant)?.outboundSigningSecret
  const id = header(req, 'webhook-id')
  const stamp = Number(header(req, 'webhook-timestamp'))
  const given = header(req, 'webhook-signature')
  if (!secret || !id || !Number.isInteger(stamp) || !given) return false
  if (Math.abs(Math.floor(assistant.clock.now() / 1000) - stamp) > TOLERANCE_SECONDS) return false
  const body = (await pass.read(MAX_BODY)).toString('utf8')
  const expected = Buffer.from(signature(secret, id, stamp, body))
  return given.split(/\s+/).some((candidate) => {
    const one = Buffer.from(candidate)
    return one.length === expected.length && timingSafeEqual(one, expected)
  })
}

/**
 * Who may reach /aw/<sub>. The owner's key always may. Otherwise, only while the part is on:
 * the manifest is public (it holds no secret), the install address takes a code (which is only
 * worth something at the workspace's own address), and a panel needs the workspace's signature.
 */
useModuleDoor(async (assistant, method, sub, req, pass) => {
  if (pass.owner) return true
  if (!workspaceOf(assistant.config).enabled) return false
  if (method === 'GET' && sub === 'manifest.json') return true
  if (method === 'POST' && sub === 'install') return true
  if (method === 'POST' && /^panels\/[\w-]{1,40}$/.test(sub)) return signedByWorkspace(assistant, req, pass)
  return false
})

// --- the manifest -----------------------------------------------------------------------------------

type Slot = 'space.tab' | 'home.card' | 'settings.module'
type PanelDef = { title: string; slot: Slot; build: (view: View) => Promise<Answer> }

export function manifest(assistant: Assistant): Record<string, unknown> {
  const s = workspaceOf(assistant.config)
  const base = `${(origin(s.publicUrl) ?? '').replace(/\/$/, '')}/aw/`
  const name = assistant.config.name || 'Assistant'
  return {
    format: 'agent-workspace-module/1',
    id: s.key,
    name,
    version: '1',
    description: `${name}, your assistant: what it did, what needs you, its work, drafts, memory and spending, drawn here from the assistant itself.`,
    baseUrl: base,
    install: 'install',
    account: { name },
    scopes: [],
    panels: Object.entries(PANELS).map(([id, panel]) => ({ id, slot: panel.slot, title: panel.title, entry: `panels/${id}` })),
  }
}

registerRoute('GET', '/aw/manifest.json', ({ assistant }) => {
  if (!origin(workspaceOf(assistant.config).publicUrl)) throw refuse(409, 'Set settings.workspace.publicUrl first: the address the workspace reaches this assistant at.')
  return manifest(assistant)
})

// --- the install ------------------------------------------------------------------------------------

/** Trades the one-time code for the signing secret, at the workspace's own address only. */
registerRoute('POST', '/aw/install', async ({ assistant, body }) => {
  const s = workspaceOf(assistant.config)
  const input = await body(MAX_BODY)
  const code = typeof input.code === 'string' ? input.code : ''
  const exchange = typeof input.exchange === 'string' ? input.exchange : ''
  const home = origin(s.url)
  // A code that says to trade it somewhere else is not this workspace's.
  if (!code || !home || origin(exchange) !== home) throw refuse(400, 'That install is not from the workspace in settings.workspace.url.')
  const answer = await fetch(`${home}/api/v1/connected-modules/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!answer.ok) throw refuse(502, `The workspace refused the install code (${answer.status}).`)
  const got = (await answer.json()) as Partial<Kept> & { clientSecret?: string }
  if (!got.moduleId || !got.outboundSigningSecret) throw refuse(502, 'The workspace answered without a signing secret.')
  // The account's own secret is not kept: these panels only answer, they never call the workspace.
  keep(assistant, { moduleId: got.moduleId, workspaceId: got.workspaceId ?? '', accountId: got.accountId ?? '', outboundSigningSecret: got.outboundSigningSecret })
  assistant.store.log('info', 'Installed in the workspace as a connected module.')
  return { ok: true }
})

// --- a panel request --------------------------------------------------------------------------------

type Block = Record<string, unknown>
type Panel = { format?: 'aw-panel/1'; title?: string; blocks: Block[]; state?: string; refresh?: { afterSeconds: number } }
type Answer = { panel: Panel } | { errors: Record<string, string> } | { done: { message?: string } } | { close: true }
type Pressed = { id: string; values: Record<string, unknown> }
/** What a builder gets: the assistant, the button pressed (if any) and the state the panel last gave. */
type View = { assistant: Assistant; action?: Pressed; state: string; say: (text: string) => void }

registerRoute('POST', '/aw/panels/:id', async ({ assistant, params, body }) => {
  const panel = PANELS[params.id!]
  if (!panel) throw refuse(404, 'No such panel.')
  const input = await body(MAX_BODY)
  const viewer = text((input.viewer as Record<string, unknown> | undefined)?.account)
  const owners = workspaceOf(assistant.config).owners
  if (!owners.includes(viewer)) return { panel: { format: 'aw-panel/1', ...notYours(viewer) } }
  const action = input.action && typeof input.action === 'object' ? (input.action as { id?: unknown; values?: unknown }) : undefined
  const pressed = action && typeof action.id === 'string' ? { id: action.id, values: (action.values && typeof action.values === 'object' ? action.values : {}) as Record<string, unknown> } : undefined
  // A press is the owner here, as it is on the dashboard.
  if (pressed) assistant.ownerPresent()
  let said = ''
  const view: View = { assistant, action: pressed, state: text(input.state), say: (line) => void (said = line) }
  let answer: Answer
  try {
    answer = await panel.build(view)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    answer = { panel: { blocks: [callout(`That didn't work: ${message}`, 'danger')] } }
  }
  if (said && 'panel' in answer) answer.panel.blocks.unshift(callout(said, 'success'))
  // Every panel names its format, as Workspace requires.
  if ('panel' in answer) answer.panel = { format: 'aw-panel/1', ...answer.panel }
  return answer
})

function notYours(viewer: string): Panel {
  return {
    blocks: [
      { type: 'text', text: 'This assistant is somebody\'s own. Only the accounts its owner lists see it here.', style: 'muted' },
      ...(viewer ? [{ type: 'fields', items: [{ label: 'Your account', value: viewer }] }] : []),
      { type: 'text', text: 'If it is yours, add that id to settings.workspace.owners in the assistant\'s config.json.', style: 'muted' },
    ],
  }
}

// --- calling the dashboard's own routes, in this process ---------------------------------------------

/** Calls a route of the dashboard as the owner. Undefined when no loaded part answers it. */
export async function call<T = Record<string, unknown>>(assistant: Assistant, method: string, path: string, input: Record<string, unknown> = {}): Promise<T | undefined> {
  const url = new URL(path, 'http://assistant.local')
  const found = findRoute(method, url.pathname)
  if (!found) return undefined
  const res = { statusCode: 200, headersSent: false, writableEnded: false, setHeader() {}, getHeader() {}, writeHead() { return this }, write() { return true }, end() { this.writableEnded = true; return this } }
  const req = { method, headers: {}, url: path } as unknown as IncomingMessage
  const ctx: RouteContext = { assistant, req, res: res as unknown as ServerResponse, url, params: found.params, body: async () => input }
  return (await found.route.handler(ctx)) as T
}

// --- small pieces ------------------------------------------------------------------------------------

const text = (v: unknown) => (typeof v === 'string' ? v : '')
/** One line of at most n characters: panels take short labels. */
const clip = (v: unknown, n = 200) => {
  const t = text(v).replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}
/**
 * Markdown as plain paragraphs. A panel's text is plain (only some Workspace versions draw bold and links), and a line
 * break inside one block is not kept, so each paragraph becomes a block of its own.
 */
export function plain(v: unknown): string[] {
  const lines = text(v)
    .replace(/```[\w-]*\n?/g, '')
    .split('\n')
    .map((line) => {
      const row = /^\s*\|(.*)\|\s*$/.exec(line)
      if (row) return /^[\s|:-]+$/.test(row[1]!) ? '' : row[1]!.split('|').map((c) => c.trim()).filter(Boolean).join(' · ')
      return line.replace(/^\s*#{1,6}\s+/, '').replace(/^\s*[-*]\s+/, '• ')
    })
    .map((line) => line.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)'))
  const paragraphs: string[] = []
  let current: string[] = []
  for (const line of lines) {
    // A list item or a table row stands on its own; a blank line ends a paragraph.
    if (!line.trim() || line.startsWith('• ') || line.includes(' · ')) {
      if (current.length) paragraphs.push(current.join(' '))
      current = []
      if (line.trim()) paragraphs.push(line.trim())
    } else current.push(line.trim())
  }
  if (current.length) paragraphs.push(current.join(' '))
  return paragraphs.filter(Boolean).map((p) => (p.length > 4000 ? `${p.slice(0, 3999)}…` : p))
}
/** Paragraphs as text blocks, at most `most` of them. */
const prose = (v: unknown, style?: string, most = 40): Block[] => {
  const all = plain(v)
  const shown = all.slice(0, most).map((p) => ({ type: 'text', text: p, ...(style ? { style } : {}) }))
  return all.length > most ? [...shown, { type: 'text', text: `… and ${all.length - most} more paragraphs.`, style: 'muted' }] : shown
}
const iso = (ms: unknown) => (typeof ms === 'number' && ms > 0 ? new Date(ms).toISOString() : undefined)
const callout = (line: string, tone?: string): Block => ({ type: 'text', text: clip(line, 4000), style: 'callout', ...(tone ? { tone } : {}) })
const heading = (line: string): Block => ({ type: 'text', text: clip(line), style: 'heading' })
const muted = (line: string): Block => ({ type: 'text', text: clip(line, 4000), style: 'muted' })
const section = (title: string, blocks: Block[]): Block => ({ type: 'section', title: clip(title), blocks })
const money = (n: unknown) => (typeof n === 'number' ? `$${n.toFixed(2)}` : '-')
const badge = (word: string, tone: string) => ({ text: word, tone })
const STATUS_TONE: Record<string, string> = { done: 'success', running: 'agent', queued: 'info', failed: 'danger', cancelled: 'neutral', waiting: 'warning' }
/** An id a block takes: letters, digits and _ - . : only. */
const idOf = (v: unknown) => String(v).replace(/[^\w.:-]/g, '_').slice(0, 80) || '_'

type Snapshot = Awaited<ReturnType<Assistant['snapshot']>> & Record<string, unknown>
const snapshot = async (assistant: Assistant) => (await assistant.snapshot()) as Snapshot

// --- the panels -------------------------------------------------------------------------------------

/** What the cards ask of you, with a button for each answer. Shared by Now and the Home card. */
async function cardBlocks(view: View, limit = 20): Promise<Block[]> {
  const { assistant, action } = view
  if (action) {
    const [kind, id, choice] = action.id.split(':')
    const note = text(action.values.note)
    let result: { ok?: boolean; text?: string } | undefined
    if (kind === 'approval' && (choice === 'approve' || choice === 'decline' || choice === 'always')) result = assistant.decide(+id!, choice, note, 'workspace')
    else if (kind === 'pitch' && (choice === 'do' || choice === 'later' || choice === 'no' || choice === 'less')) result = assistant.judge(+id!, choice, note, 'workspace')
    else if (kind === 'question') {
      const answer = text(action.values.answer).trim() || text(action.values.option)
      if (answer) result = assistant.answer(+id!, answer, 'workspace')
    } else if (kind === 'card') {
      const [, part, cardId, cardAction] = action.id.split(':')
      result = await assistant.act(part!, cardId!, cardAction!, note)
    }
    if (result?.text) view.say(result.text)
  }
  const cards = ((await snapshot(assistant)).cards ?? []) as Record<string, unknown>[]
  if (!cards.length) return [muted('Nothing needs you.')]
  const blocks: Block[] = []
  for (const card of cards.slice(0, limit)) {
    const outside = card.outside ? ' It read outside content first.' : ''
    if (card.type === 'approval') {
      blocks.push(
        section(`Needs your yes: ${clip(card.summary, 150)}`, [
          ...prose(`${text(card.reason) || 'A rule holds this call back.'}${outside}`),
          ...prose(card.detail, 'muted', 20),
          {
            type: 'buttons',
            items: [
              { label: 'Approve', action: { id: `approval:${card.id}:approve` }, style: 'primary' },
              { label: 'Deny', action: { id: `approval:${card.id}:decline` }, style: 'secondary' },
              ...(card.offerAlways ? [{ label: 'Always allow', action: { id: `approval:${card.id}:always` }, style: 'secondary', confirm: { title: 'Always allow this kind of call?', body: `Rule: ${clip(card.rule)}` } }] : []),
            ],
          },
        ]),
      )
    } else if (card.type === 'question') {
      const options = (Array.isArray(card.options) ? card.options : []).map((o) => clip(o, 60)).filter(Boolean).slice(0, 8)
      blocks.push(
        section(`Question: ${clip(card.question, 150)}`, [
          ...(options.length ? [{ type: 'buttons', items: options.map((o, i) => ({ label: o, action: { id: `question:${card.id}:${i}`, values: { option: o } }, style: 'secondary' })) }] : []),
          {
            type: 'form',
            id: `question-${idOf(card.id)}`,
            schema: { type: 'object', properties: { answer: { type: 'string', title: 'Or answer in your own words', maxLength: 2000 } }, required: ['answer'] },
            ui: { widgets: { answer: 'textarea' } },
            submit: { label: 'Answer', action: { id: `question:${card.id}:own` } },
          },
        ]),
      )
    } else if (card.type === 'pitch') {
      blocks.push(
        section(`Idea: ${clip(card.title, 150)}`, [
          ...prose(`${text(card.why)}${outside}`),
          { type: 'fields', items: [{ label: 'Plan', value: clip(card.plan) }, { label: 'Effort', value: clip(card.effort) || '-' }] },
          {
            type: 'buttons',
            items: [
              { label: 'Do it', action: { id: `pitch:${card.id}:do` }, style: 'primary' },
              { label: 'Later', action: { id: `pitch:${card.id}:later` }, style: 'secondary' },
              { label: 'No', action: { id: `pitch:${card.id}:no` }, style: 'secondary' },
              { label: 'Less like this', action: { id: `pitch:${card.id}:less` }, style: 'secondary' },
            ],
          },
        ]),
      )
    } else if (card.type === 'part') {
      const actions = (Array.isArray(card.actions) ? card.actions : []) as { id?: unknown; label?: unknown; primary?: unknown }[]
      blocks.push(
        section(clip(card.title, 200), [
          ...prose(card.text),
          ...prose(card.detail, 'muted', 20),
          ...(actions.length
            ? [{ type: 'buttons', items: actions.slice(0, 10).map((a) => ({ label: clip(a.label, 60) || clip(a.id, 60), action: { id: `card:${idOf(card.part)}:${idOf(card.id)}:${idOf(a.id)}` }, style: a.primary ? 'primary' : 'secondary' })) }]
            : []),
        ]),
      )
    }
  }
  if (cards.length > limit) blocks.push(muted(`And ${cards.length - limit} more.`))
  return blocks
}

/** Now: what it did, what needs you, what it is doing. */
async function now(view: View): Promise<Answer> {
  const { assistant } = view
  if (view.action?.id === 'did:seen') {
    await call(assistant, 'POST', '/api/did/seen')
    view.say('Marked as seen.')
  } else if (view.action?.id.startsWith('stop:')) {
    const lane = view.action.id.slice(5)
    assistant.cancel(lane)
    view.say(`Stopped what ran in the ${lane} lane.`)
  } else if (view.action?.id === 'undo:last') {
    const r = await call<{ text?: string; message?: string }>(assistant, 'POST', '/api/history/undo')
    view.say(text(r?.text) || text(r?.message) || 'Undone.')
  }
  const cards = await cardBlocks(view.action?.id.startsWith('did:') || view.action?.id.startsWith('stop:') || view.action?.id === 'undo:last' ? { ...view, action: undefined } : view)
  const s = await snapshot(assistant)
  const blocks: Block[] = []
  const modes = (Array.isArray(s.modes) ? s.modes : []) as { name?: string; until?: number }[]
  if (s.paused) blocks.push(callout('Routines are paused after failures.', 'warning'))
  if (s.overBudget) blocks.push(callout('The spending limit is reached.', 'warning'))
  if (s.quiet) blocks.push(callout('Quiet time is on.', 'info'))
  for (const m of modes) blocks.push(callout(`Mode ${clip(m.name, 60)} is on${m.until ? ` until ${new Date(m.until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: text(s.timezone) || undefined })}` : ''}.`, 'info'))

  // What it did since you last looked.
  const did = await call<{ events?: Record<string, unknown>[]; seen?: number }>(assistant, 'GET', '/api/did')
  if (did) {
    const events = (did.events ?? []).slice().reverse()
    const fresh = events.filter((e) => (e.finished as number) > (did.seen ?? 0))
    blocks.push(heading('What it did'))
    blocks.push(
      events.length
        ? {
            type: 'list',
            items: events.slice(0, 12).map((e) => ({
              id: idOf(e.id),
              title: clip(text(e.said) ? `“${text(e.said)}”` : e.title),
              subtitle: clip(e.error ? `Failed: ${text(e.error)}` : e.result),
              status: badge(text(e.status) || 'done', STATUS_TONE[text(e.status)] ?? 'neutral'),
              meta: clip(`${text(e.lane)}${(e.finished as number) > (did.seen ?? 0) ? ' · new' : ''}`),
            })),
            empty: 'Nothing since you last looked.',
          }
        : muted('Nothing since you last looked.'),
    )
    const buttons: Block[] = []
    if (fresh.length) buttons.push({ label: 'Mark as seen', action: { id: 'did:seen' }, style: 'secondary' })
    if (findRoute('POST', '/api/history/undo')) buttons.push({ label: 'Undo the last file change', action: { id: 'undo:last' }, style: 'secondary', confirm: { title: 'Undo the last file change?', body: 'The newest change it made to your files is put back whole.' } })
    if (buttons.length) blocks.push({ type: 'buttons', items: buttons })
  }

  blocks.push(heading('Needs you'), ...cards)

  const working = (Array.isArray(s.working) ? s.working : []) as Record<string, unknown>[]
  blocks.push(heading('Right now'))
  if (working.length) {
    blocks.push({
      type: 'list',
      items: working.map((w) => ({ id: idOf(`${w.lane}-${w.event}`), title: clip(w.title), meta: clip(text(w.lane)), status: badge('running', 'agent') })),
    })
    const lanes = [...new Set(working.map((w) => text(w.lane)))].filter(Boolean).slice(0, 10)
    blocks.push({ type: 'buttons', items: lanes.map((lane) => ({ label: `Stop ${lane}`.slice(0, 60), action: { id: `stop:${idOf(lane)}` }, style: 'danger', confirm: { title: `Stop what runs in the ${lane} lane?` } })) })
  } else blocks.push(muted('Nothing is running.'))

  const spent = (s.spent ?? {}) as Record<string, number>
  blocks.push({
    type: 'fields',
    items: [
      { label: 'Spent today', value: `${money(spent.today)} of ${money(spent.dailyLimit)}` },
      { label: 'This month', value: `${money(spent.month)} of ${money(spent.monthlyLimit)}` },
      { label: 'Initiative', value: String(s.initiative ?? '-') },
      { label: 'Power', value: clip(s.mode) || '-' },
    ],
  })
  // While something runs, look again soon; otherwise now and then.
  return { panel: { blocks, refresh: { afterSeconds: working.length ? 5 : 30 } } }
}

/** Chat: the conversation, newest last, and a box to write in. Replies arrive on the next refresh. */
async function chat(view: View): Promise<Answer> {
  const { assistant, action } = view
  if (action?.id === 'send') {
    const message = text(action.values.message).trim()
    if (!message) return { errors: { message: 'Write something first.' } }
    await assistant.take(message, 'dashboard', [])
  }
  const messages = assistant.store.recentMessages(30) as unknown as { id: number; role: string; text: string; created: number }[]
  const s = await snapshot(assistant)
  const name = clip(s.name) || 'Assistant'
  const busy = ((s.working ?? []) as { lane?: string }[]).some((w) => w.lane === 'chat')
  let blocks: Block[] = messages.slice(-20).map((m) =>
    section(m.role === 'user' ? 'You' : name, prose(m.text, m.role === 'user' ? 'muted' : undefined, 30)),
  )
  // A panel is 64 KB at most: the oldest messages give way.
  while (blocks.length > 1 && JSON.stringify(blocks).length > 56 * 1024) blocks = blocks.slice(1)
  if (!blocks.length) blocks.push(muted('No messages yet.'))
  if (busy) blocks.push({ type: 'status', state: 'working', label: `${name} is writing` })
  blocks.push({
    type: 'form',
    id: 'chat',
    schema: { type: 'object', properties: { message: { type: 'string', title: 'Message', maxLength: 4000 } }, required: ['message'] },
    ui: { widgets: { message: 'textarea' } },
    values: { message: '' },
    submit: { label: 'Send', action: { id: 'send' } },
  })
  return { panel: { blocks, refresh: { afterSeconds: busy || action?.id === 'send' ? 5 : 30 } } }
}

/** Work: events, open loops, routines and the queue. */
async function work(view: View): Promise<Answer> {
  const { assistant, action } = view
  if (action?.id.startsWith('routine:')) {
    const r = await call<{ text?: string }>(assistant, 'POST', `/api/routines/${encodeURIComponent(action.id.slice(8))}/run`)
    view.say(text(r?.text) || 'Started.')
  } else if (action?.id.startsWith('loop:')) {
    const [, id, how] = action.id.split(':')
    await call(assistant, 'POST', `/api/loops/${id}/close`, how === 'drop' ? { dropped: true } : {})
    view.say(how === 'drop' ? 'Dropped.' : 'Marked done.')
  } else if (action?.id.startsWith('cancel:')) {
    const r = await call<{ cancelled?: boolean }>(assistant, 'POST', `/api/events/${action.id.slice(7)}/cancel`)
    view.say(r?.cancelled ? 'Cancelled.' : 'It had already finished.')
  }
  const s = await snapshot(assistant)
  const blocks: Block[] = []
  const events = ((await call<{ events?: Record<string, unknown>[] }>(assistant, 'GET', '/api/events'))?.events ?? []).slice(0, 40)
  blocks.push(
    section('Events', [
      {
        type: 'table',
        columns: [
          { id: 'title', label: 'Work' },
          { id: 'lane', label: 'Lane' },
          { id: 'status', label: 'State', kind: 'badge' },
          { id: 'created', label: 'When', kind: 'time' },
        ],
        rows: events.map((e) => ({
          id: idOf(e.id),
          cells: { title: clip(e.title), lane: clip(e.lane), status: badge(text(e.status), STATUS_TONE[text(e.status)] ?? 'neutral'), created: iso(e.created) ?? '' },
        })),
      },
      ...(events.length ? [] : [muted('No work yet.')]),
      ...(events.some((e) => e.status === 'queued' || e.status === 'running')
        ? [{ type: 'buttons', items: events.filter((e) => e.status === 'queued' || e.status === 'running').slice(0, 10).map((e) => ({ label: `Cancel #${e.id}`, action: { id: `cancel:${e.id}` }, style: 'danger', confirm: { title: `Cancel “${clip(e.title, 120)}”?` } })) }]
        : []),
    ]),
  )
  const loops = ((s.loops ?? []) as Record<string, unknown>[]).filter((l) => l.status === 'open')
  blocks.push(
    section('Open loops', [
      {
        type: 'list',
        items: loops.slice(0, 50).map((l) => ({ id: idOf(l.id), title: clip(l.title), meta: l.due ? `due ${new Date(l.due as number).toDateString()}` : undefined, action: { id: `loop:${l.id}:done` } })),
        empty: 'No open loops.',
      },
      ...(loops.length ? [muted('Tap a loop to mark it done.')] : []),
    ]),
  )
  const routines = (s.routines ?? []) as Record<string, unknown>[]
  blocks.push(
    section('Routines', [
      {
        type: 'table',
        columns: [
          { id: 'name', label: 'Routine' },
          { id: 'when', label: 'When' },
          { id: 'next', label: 'Next', kind: 'time' },
          { id: 'on', label: 'On', kind: 'badge' },
        ],
        rows: routines.map((r) => ({ id: idOf(r.name), cells: { name: clip(r.name), when: clip(r.when), next: iso(r.next) ?? '', on: r.enabled ? badge('on', 'success') : badge('off', 'neutral') } })),
      },
      ...(routines.length ? [] : [muted('No routines.')]),
      ...(routines.length ? [{ type: 'buttons', items: routines.filter((r) => r.enabled).slice(0, 10).map((r) => ({ label: `Run ${clip(r.name, 50)}`, action: { id: `routine:${idOf(r.name)}` }, style: 'secondary' })) }] : []),
    ]),
  )
  const queue = (s.queue ?? []) as Record<string, unknown>[]
  if (queue.length) blocks.push(section('Waiting', [{ type: 'list', items: queue.slice(0, 50).map((q) => ({ id: idOf(q.id), title: clip(q.title), meta: clip(q.lane) })) }]))
  return { panel: { blocks, refresh: { afterSeconds: 30 } } }
}

/** Ready: drafts it prepared before you asked. */
async function ready(view: View): Promise<Answer> {
  const { assistant, action } = view
  if (!findRoute('GET', '/api/prepared')) return { panel: { blocks: [muted('The prepared-work part is not loaded.')] } }
  if (action) {
    const [verb, id] = action.id.split(':')
    if (verb === 'save') {
      const r = await call<{ text?: string }>(assistant, 'PUT', `/api/prepared/${id}`, { draft: text(action.values.draft) })
      view.say(text(r?.text) || 'Saved.')
    } else if (verb === 'do' || verb === 'done' || verb === 'dismiss') {
      const r = await call<{ text?: string }>(assistant, 'POST', `/api/prepared/${id}/${verb}`, {})
      view.say(text(r?.text) || 'Done.')
    }
  }
  const items = ((await call<{ items?: Record<string, unknown>[] }>(assistant, 'GET', '/api/prepared'))?.items ?? []).filter((i) => i.status === 'ready')
  if (!items.length) return { panel: { blocks: [muted('Nothing is ready for you.')], refresh: { afterSeconds: 60 } } }
  const blocks: Block[] = items.slice(0, 15).map((i) =>
    section(clip(i.title), [
      ...prose(i.why),
      ...prose(i.about, 'muted', 5),
      {
        type: 'form',
        id: `draft-${idOf(i.id)}`,
        schema: { type: 'object', properties: { draft: { type: 'string', title: 'Draft', maxLength: 20000 } } },
        ui: { widgets: { draft: 'textarea' } },
        values: { draft: text(i.draft) },
        submit: { label: 'Save my edits', action: { id: `save:${i.id}` } },
      },
      {
        type: 'buttons',
        items: [
          { label: 'Do it', action: { id: `do:${i.id}` }, style: 'primary', confirm: { title: 'Let it carry this out?', body: 'It runs a turn of its own for it, sending included.' } },
          { label: 'I did it', action: { id: `done:${i.id}` }, style: 'secondary' },
          { label: 'Not useful', action: { id: `dismiss:${i.id}` }, style: 'secondary' },
        ],
      },
    ]),
  )
  return { panel: { blocks, refresh: { afterSeconds: 120 } } }
}

/** Usage: spending and tokens by day and by lane. */
async function usage(view: View): Promise<Answer> {
  const s = await snapshot(view.assistant)
  const rows = ((await call<{ rows?: { day: string; lane: string; cost: number; tokens: number; turns: number }[] }>(view.assistant, 'GET', '/api/usage'))?.rows ?? [])
  const days = [...new Set(rows.map((r) => r.day))].sort().slice(-30)
  const lanes = [...new Set(rows.map((r) => r.lane))].slice(0, 10)
  const spent = (s.spent ?? {}) as Record<string, number>
  const tokens = (s.tokens ?? {}) as Record<string, number>
  const turns = (s.turns ?? {}) as Record<string, number>
  const blocks: Block[] = [
    {
      type: 'fields',
      items: [
        { label: 'Today', value: `${money(spent.today)} of ${money(spent.dailyLimit)}` },
        { label: 'This month', value: `${money(spent.month)} of ${money(spent.monthlyLimit)}` },
        { label: 'Tokens today', value: tokens.today ?? 0, kind: 'number' },
        { label: 'Turns today', value: turns.today ?? 0, kind: 'number' },
      ],
    },
  ]
  if (days.length)
    blocks.push(
      section('Cost by day', [
        {
          type: 'chart',
          kind: 'bar',
          x: days.map((d) => d.slice(5)),
          series: lanes.map((lane) => ({ name: lane, values: days.map((d) => Math.round(rows.filter((r) => r.day === d && r.lane === lane).reduce((a, r) => a + r.cost, 0) * 100) / 100) })),
        },
      ]),
    )
  const lanesNow = (s.usage ?? {}) as Record<string, { turns: number; tokens: number; cost: number }>
  blocks.push(
    section('Today by lane', [
      {
        type: 'table',
        columns: [
          { id: 'lane', label: 'Lane' },
          { id: 'turns', label: 'Turns', kind: 'number' },
          { id: 'tokens', label: 'Tokens', kind: 'number' },
          { id: 'cost', label: 'Cost' },
        ],
        rows: Object.entries(lanesNow).map(([lane, u]) => ({ id: idOf(lane), cells: { lane, turns: u.turns, tokens: u.tokens, cost: money(u.cost) } })),
      },
    ]),
  )
  return { panel: { blocks, refresh: { afterSeconds: 300 } } }
}

/** Memory: what it keeps in mind about you, read only here. Change it on the dashboard or in the files. */
async function memory(view: View): Promise<Answer> {
  const files = ((await call<{ files?: { name: string; text: string; limit?: number }[] }>(view.assistant, 'GET', '/api/memory'))?.files ?? [])
  if (!files.length) return { panel: { blocks: [muted('It keeps nothing in mind yet.')] } }
  return {
    panel: {
      blocks: files.slice(0, 20).map((f) => section(f.name, [...(plain(f.text).length ? prose(f.text, undefined, 60) : [muted('(empty)')]), muted(`${f.text.length}${f.limit ? ` of ${f.limit}` : ''} characters`)])),
      refresh: { afterSeconds: 300 },
    },
  }
}

/** The Home card: what needs you, in short, and how much it did today. */
async function brief(view: View): Promise<Answer> {
  const cards = await cardBlocks(view, 3)
  const s = await snapshot(view.assistant)
  const working = ((s.working ?? []) as unknown[]).length
  const all = ((s.cards ?? []) as unknown[]).length
  return {
    panel: {
      blocks: [
        { type: 'status', state: working ? 'working' : all ? 'waiting' : 'ok', label: working ? `Working on ${working} thing${working === 1 ? '' : 's'}` : all ? `${all} thing${all === 1 ? '' : 's'} need${all === 1 ? 's' : ''} you` : 'All quiet' },
        ...cards,
      ],
      refresh: { afterSeconds: working ? 15 : 60 },
    },
  }
}

/** Its settings in the workspace: modes and how much it does on its own. */
async function setup(view: View): Promise<Answer> {
  const { assistant, action } = view
  if (action?.id.startsWith('mode:')) {
    const [, name, how] = action.id.split(':')
    const r = await call<{ text?: string }>(assistant, 'POST', `/api/modes/${encodeURIComponent(name!)}`, how === 'on' ? { on: true } : { on: false })
    view.say(text(r?.text) || 'Done.')
  }
  const modes = ((await call<{ modes?: { name: string; description?: string; on?: boolean }[] }>(assistant, 'GET', '/api/modes'))?.modes ?? []).slice(0, 10)
  const s = await snapshot(assistant)
  const blocks: Block[] = [
    { type: 'fields', items: [{ label: 'Initiative', value: String(s.initiative ?? '-') }, { label: 'Power', value: clip(s.mode) || '-' }, { label: 'Presets', value: clip(((s.presets ?? []) as string[]).join(', ')) || 'none' }] },
  ]
  if (modes.length)
    blocks.push(
      section('Modes', [
        {
          type: 'list',
          items: modes.map((m) => {
            const on = m.on ?? false
            return { id: idOf(m.name), title: clip(m.name), subtitle: clip(m.description), status: on ? badge('on', 'success') : badge('off', 'neutral'), action: { id: `mode:${idOf(m.name)}:${on ? 'off' : 'on'}` } }
          }),
        },
        muted('Tap a mode to switch it.'),
      ]),
    )
  blocks.push(muted('Everything else is in its own dashboard and in the files of its home folder.'))
  return { panel: { blocks } }
}

/** The views, by panel id. The manifest lists them in this order. */
export const PANELS: Record<string, PanelDef> = {
  now: { title: 'Now', slot: 'space.tab', build: now },
  chat: { title: 'Chat', slot: 'space.tab', build: chat },
  work: { title: 'Work', slot: 'space.tab', build: work },
  ready: { title: 'Ready', slot: 'space.tab', build: ready },
  usage: { title: 'Usage', slot: 'space.tab', build: usage },
  memory: { title: 'Memory', slot: 'space.tab', build: memory },
  brief: { title: 'Your assistant', slot: 'home.card', build: brief },
  setup: { title: 'Assistant settings', slot: 'settings.module', build: setup },
}
