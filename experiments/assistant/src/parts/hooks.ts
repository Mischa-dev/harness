// Hooks: how a service outside (a code host, a build server, a doorbell) tells the assistant
// that something happened, with POST /hook/<name>. docs/hooks.md is the owner's guide.
//
// A hook named under "settings": { "hooks": { "<name>": { ... } } } in config.json gets
//   - a token or a signing secret of its own, which opens that one route and nothing else,
//   - filters run by plain code, so an event nobody cares about never wakes a model,
//   - protection against the same delivery arriving twice (kept for a day, across restarts),
//   - a rate limit, and a window in which a burst of events becomes one.
// A hook with no entry still works, with the dashboard key, as it always did.
//
// What is in this file, in order: the settings, the check at the door (handed to src/server.ts),
// the judging of one event (filters, the text for the model, the delivery id), the table of
// deliveries already seen (also used by POST /api/message in src/routes.ts), the rate limit,
// held bursts, counters, the routes, the "/hooks" chat command and the "hooks" command line.
//
// To change it:
//   - a new setting: add it to HookSchema and DEFAULTS, then use it in admit() or takeIn()
//   - another way to prove who is sending: admit() is the only place that decides
//   - what the model is told about an event: prompts/hook.md (prompts/hook-trusted.md for a
//     hook marked trusted), or a file of its own named by the hook's "prompt" setting
//   - what "/hooks" answers: the sentences registered under "hooks." below, in a words.json
//   - events under some names handled by other code than the model: registerHookHandler
//
// State. Table hooks_seen: one row per delivery id, until it is forgotten, with the event it became
// (so a delivery whose event a limit dropped before its turn is forgotten again). In the kv table:
//   hooks:<name>:held    events waiting to go out as one
//   hooks:<name>:rate    when the last events were let in (for the rate limit)
//   hooks:<name>:stats   counters and the time of the last event
// No token and no secret is ever written anywhere: settings name an environment variable.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { Type } from 'typebox'
import { Assistant } from '../assistant.ts'
import { flag, noStrayOptions, option } from '../cli/args.ts'
import { command, err, fail, json, misuse, needHome, next, out } from '../cli/io.ts'
import { HOUR, localStamp, MINUTE } from '../clock.ts'
import type { Config } from '../config.ts'
import { fill, readPrompt, type Paths } from '../home.ts'
import { promptValues } from '../prompt.ts'
import { provide, refuse, registerCommand, registerHook, registerRoute, registerSettings, registerWake, settingsOf, type RouteContext } from '../registry.ts'
import { readRaw, useHookDoor, type HookPass } from '../server.ts'
import type { Store } from '../store.ts'
import { registerWords, say } from '../words.ts'
// The plain "hook" wake lives there. Importing it first makes sure the one below replaces it, whatever imported what.
import '../wakes.ts'

// --- settings: config.settings.hooks, one entry per hook name ---------------------------------------

const NAME = /^[\w-]{1,64}$/
const ENV_NAME = '^[A-Za-z_][A-Za-z0-9_]*$'
const HEADER_NAME = "^[A-Za-z0-9!#$%&'*+.^_`|~-]+$"

type Filter = Record<string, string | string[]>

export type HookSettings = {
  enabled: boolean
  tokenEnv?: string
  tokenHeader?: string
  secretEnv?: string
  signatureHeader: string
  timestampHeader?: string
  toleranceSeconds: number
  match?: Filter
  ignore?: Filter
  text?: string[]
  coalesceSeconds: number
  idKey?: string
  rememberHours: number
  perMinute: number
  maxBytes: number
  lane: string
  profile?: string
  note?: string
  trusted: boolean
  prompt?: string
  triage: boolean
  shownChars: number
  fieldChars: number
  coalesceMax: number
  coalesceShown: number
}

/** What a hook gets for every setting its entry leaves out. A hook with no entry at all runs on exactly these. */
const DEFAULTS: HookSettings = {
  enabled: true,
  signatureHeader: 'x-signature-256',
  toleranceSeconds: 300,
  coalesceSeconds: 0,
  rememberHours: 24,
  perMinute: 30,
  maxBytes: 1_000_000,
  lane: 'background',
  trusted: false,
  triage: true,
  shownChars: 16_000,
  fieldChars: 4_000,
  coalesceMax: 100,
  coalesceShown: 60,
}

const filter = (description: string) => Type.Record(Type.String(), Type.Union([Type.String(), Type.Array(Type.String())]), { description, maxProperties: 50 })

const HookSchema = Type.Object(
  {
    // Each "default" below is what an entry that leaves the key out gets (DEFAULTS), so a settings form shows an unset switch as it really is.
    enabled: Type.Optional(Type.Boolean({ description: 'Off refuses every event for this hook without deleting its entry. Default: on.', default: DEFAULTS.enabled })),
    tokenEnv: Type.Optional(Type.String({ description: 'Name of the environment variable that holds this hook\'s own token. The sender puts the token in "Authorization: Bearer <token>". It opens this hook and nothing else. If the variable is empty the hook refuses everyone.', pattern: ENV_NAME })),
    tokenHeader: Type.Optional(Type.String({ description: 'For a sender that cannot set an Authorization header: the header it puts the bare token in instead, such as "x-gitlab-token".', pattern: HEADER_NAME })),
    secretEnv: Type.Optional(Type.String({ description: 'Name of the environment variable that holds a signing secret. The sender signs the exact body with HMAC-SHA256 and puts the result in signatureHeader. If the variable is empty the hook refuses everyone.', pattern: ENV_NAME })),
    signatureHeader: Type.Optional(Type.String({ description: 'The header that carries the signature, as "sha256=<hex>" or bare hex. Default: x-signature-256. GitHub uses x-hub-signature-256.', pattern: HEADER_NAME, default: DEFAULTS.signatureHeader })),
    timestampHeader: Type.Optional(Type.String({ description: 'A header in which the sender says when it sent the event (seconds or milliseconds since 1970, or an ISO date). An event without it, or older or newer than toleranceSeconds, is refused. With secretEnv, the signature must then cover "<timestamp>.<body>".', pattern: HEADER_NAME })),
    toleranceSeconds: Type.Optional(Type.Integer({ description: 'How far the timestamp may be from now. Default: 300.', minimum: 1, maximum: 86_400, default: DEFAULTS.toleranceSeconds })),
    match: Type.Optional(filter('Only events where every entry holds are taken. Each entry is a dotted path into the JSON body (or "header:<name>") and what it must be: a string, a list of strings (any of them), or "/regex/".')),
    ignore: Type.Optional(filter('Events where any entry holds are dropped. Written like match.')),
    text: Type.Optional(Type.Array(Type.String(), { description: 'Which dotted paths of the body the model is shown, one per line. Left out: the whole body, cut to shownChars characters.', maxItems: 100 })),
    shownChars: Type.Optional(Type.Integer({ description: 'The most characters of one event the model is shown. Longer text is cut and says so. Default: 16000.', minimum: 200, maximum: 18_000, default: DEFAULTS.shownChars })),
    fieldChars: Type.Optional(Type.Integer({ description: 'With text: the most characters of each field the model is shown. Default: 4000.', minimum: 50, maximum: 18_000, default: DEFAULTS.fieldChars })),
    coalesceSeconds: Type.Optional(Type.Integer({ description: 'Events that arrive within this many seconds of the first are held and delivered as one event that lists them, oldest first. 0: each event is delivered at once. Default: 0.', minimum: 0, maximum: 86_400, default: DEFAULTS.coalesceSeconds })),
    coalesceMax: Type.Optional(Type.Integer({ description: 'With coalesceSeconds: the most events held at once. Past that the oldest are dropped, and the event that is delivered says how many. Default: 100.', minimum: 1, maximum: 1000, default: DEFAULTS.coalesceMax })),
    coalesceShown: Type.Optional(Type.Integer({ description: 'With coalesceSeconds: how many of the held events the model is shown in full, oldest first. The rest are counted. Default: 60.', minimum: 1, maximum: 200, default: DEFAULTS.coalesceShown })),
    idKey: Type.Optional(Type.String({ description: 'What identifies a delivery, so a retry is not taken twice: a dotted path into the body, "header:<name>", or a header name. Left out: the idempotency-key header, else a hash of the body.' })),
    rememberHours: Type.Optional(Type.Integer({ description: 'How long a delivery is remembered for telling duplicates. 0 switches duplicate protection off. Default: 24.', minimum: 0, maximum: 720, default: DEFAULTS.rememberHours })),
    perMinute: Type.Optional(Type.Integer({ description: 'Most events let in within any 60 seconds. More are answered 429 with retry-after. Default: 30.', minimum: 1, maximum: 600, default: DEFAULTS.perMinute })),
    maxBytes: Type.Optional(Type.Integer({ description: 'Largest body taken. A larger one is answered 413. Default: 1000000.', minimum: 100, maximum: 20_000_000, default: DEFAULTS.maxBytes })),
    lane: Type.Optional(Type.String({ description: 'The lane the event is handled in. Default: background.', default: DEFAULTS.lane })),
    profile: Type.Optional(Type.String({ description: 'A profile to use instead of the lane\'s.' })),
    note: Type.Optional(Type.String({ description: 'Your words to the assistant about this hook: why it exists and what you want done when an event arrives.', maxLength: 4000 })),
    trusted: Type.Optional(Type.Boolean({ description: 'True: events on this hook are your own words, not outside content. Leave it off for anything other people can write into. Default: off.', default: DEFAULTS.trusted })),
    prompt: Type.Optional(Type.String({ description: 'A file in prompts/ that says what the model is told when an event arrives on this hook, instead of hook.md (hook-trusted.md for a trusted hook).', pattern: '^[\\w.-]+\\.md$' })),
    triage: Type.Optional(Type.Boolean({ description: 'False: skip the triage step, so every event gets a full turn. Default: on, so the triage profile, when one is set, may decide an event needs nothing.', default: DEFAULTS.triage })),
  },
  { additionalProperties: false, description: 'One hook: who may post to it, which events count, and how they reach the assistant.' },
)

registerSettings('hooks', {
  description: 'Hooks by name: POST /hook/<name> hands the assistant an event from outside. Each entry gives the hook its own token or signing secret, filters, and limits. docs/hooks.md explains each setting.',
  schema: Type.Record(Type.String({ pattern: '^[A-Za-z0-9_-]{1,64}$' }), HookSchema, { additionalProperties: false }) as unknown as Record<string, unknown>,
  defaults: {},
})

/** The hook's settings with the defaults filled in, or undefined when it has no entry. */
export function hookOf(config: Config, name: string): HookSettings | undefined {
  const all = settingsOf<Record<string, Partial<HookSettings>>>(config, 'hooks')
  return Object.hasOwn(all, name) ? { ...DEFAULTS, ...all[name] } : undefined
}

/** A secret is read from the environment at the moment it is needed and never kept. */
const envValue = (name: string | undefined) => (name ? (process.env[name] ?? '').trim() : '')

/** Why a hook can let nobody in right now, or undefined. An env var that is named and empty never means "no token needed". */
function shut(hook: HookSettings): string | undefined {
  if (hook.tokenEnv && !envValue(hook.tokenEnv)) return `The environment variable ${hook.tokenEnv} (tokenEnv) is empty, so this hook refuses everyone. Store the token with "keys set ${hook.tokenEnv}" and restart the assistant.`
  if (hook.secretEnv && !envValue(hook.secretEnv)) return `The environment variable ${hook.secretEnv} (secretEnv) is empty, so this hook refuses everyone. Store the secret with "keys set ${hook.secretEnv}" and restart the assistant.`
  return undefined
}

/** What is wrong with a hook's settings, one line per problem. The schema checks the types; this checks the rest. */
export function hookProblems(config: Config, name: string, hook: HookSettings | undefined): string[] {
  if (!hook) return [`It has no entry under settings.hooks, so whoever posts to it must hold the dashboard key, which opens everything. Give it a token of its own: "hooks token ${name}" on the command line.`]
  const found: string[] = []
  const closed = shut(hook)
  if (closed) found.push(closed)
  if (!hook.tokenEnv && !hook.secretEnv) found.push(`It has no token of its own (no tokenEnv or secretEnv), so whoever posts to it must hold the dashboard key, which opens everything. Make a token with "hooks token ${name}" on the command line.`)
  const token = envValue(hook.tokenEnv)
  if (token && token.length < 16) found.push(`The token in ${hook.tokenEnv} is short enough to guess. Make a long random one with "hooks token ${name}".`)
  const secret = envValue(hook.secretEnv)
  if (secret && secret.length < 16) found.push(`The secret in ${hook.secretEnv} is short enough to guess. Make a long random one with "hooks token ${name}".`)
  for (const [kind, rules] of [['match', hook.match], ['ignore', hook.ignore]] as const)
    for (const [path, want] of Object.entries(rules ?? {}))
      for (const one of Array.isArray(want) ? want : [want])
        if (!reader(one)) found.push(`${kind}.${path}: "${one}" is not a regular expression JavaScript can read. ${kind === 'match' ? 'No event can pass this rule until it is fixed.' : 'This rule drops nothing until it is fixed.'}`)
  if (!config.lanes[hook.lane]) found.push(`There is no lane called "${hook.lane}". The background lane is used.`)
  if (hook.profile && !config.profiles[hook.profile]) found.push(`There is no profile called "${hook.profile}". The main profile is used.`)
  return found
}

// --- the check at the door --------------------------------------------------------------------------

const header = (headers: IncomingHttpHeaders, name: string): string | undefined => {
  const value = headers[name.toLowerCase()]
  return Array.isArray(value) ? value[0] : value
}

const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')

/** Equal or not, taking the same time whatever the two look like, also when their lengths differ. */
const sameSecret = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

/** A time a sender wrote in a header: seconds or milliseconds since 1970, or a date. */
function stampOf(text: string | undefined): number | undefined {
  const t = (text ?? '').trim()
  if (/^\d{9,11}$/.test(t)) return +t * 1000
  if (/^\d{12,14}$/.test(t)) return +t
  const parsed = t ? Date.parse(t) : NaN
  return Number.isFinite(parsed) ? parsed : undefined
}

/** A request that passed the door: who it came in as, and its body if the check already had to read it. */
type Entry = { name: string; owner: boolean; raw?: Buffer; read(maxBytes: number): Promise<Buffer> }
const entries = new WeakMap<IncomingMessage, Entry>()

/**
 * Whether a request may reach POST /hook/<name>. The owner's key always may (the server checked
 * it). Anything else must prove it holds this hook's own token, its signing secret, or both when
 * both are set. Every doubt is a no: no entry, switched off, a named variable that is empty.
 * Only headers and the body are looked at, never the address, so a token in a query string is
 * not a token. The caller is never told which check failed.
 */
async function admit(assistant: Assistant, name: string, req: IncomingMessage, pass: HookPass): Promise<boolean> {
  if (pass.owner) {
    entries.set(req, { name, owner: true, read: pass.read })
    return true
  }
  const hook = hookOf(assistant.config, name)
  if (!hook) return false
  const no = () => {
    bump(assistant, name, 'refused')
    return false
  }
  if (!hook.enabled || shut(hook) || (!hook.tokenEnv && !hook.secretEnv)) return no()
  const { headers } = req

  if (hook.tokenEnv) {
    const given = hook.tokenHeader ? header(headers, hook.tokenHeader)?.trim() : /^Bearer\s+(.+)$/i.exec(headers.authorization ?? '')?.[1]?.trim()
    if (!given || !sameSecret(given, envValue(hook.tokenEnv))) return no()
  }

  const stampText = hook.timestampHeader ? header(headers, hook.timestampHeader)?.trim() : undefined
  const stamp = stampOf(stampText)
  if (hook.timestampHeader && stamp === undefined) return no()

  let raw: Buffer | undefined
  if (hook.secretEnv) {
    const given = /^(?:sha256=)?([0-9a-f]{64})$/i.exec(header(headers, hook.signatureHeader)?.trim() ?? '')?.[1]
    if (!given) return no()
    raw = await pass.read(hook.maxBytes)
    const signer = createHmac('sha256', envValue(hook.secretEnv))
    // A timestamp nobody signed could be rewritten by whoever replays the event, so it is part of what is signed.
    if (stampText !== undefined) signer.update(`${stampText}.`)
    if (!timingSafeEqual(signer.update(raw).digest(), Buffer.from(given, 'hex'))) return no()
  }

  if (stamp !== undefined && Math.abs(assistant.clock.now() - stamp) > hook.toleranceSeconds * 1000) return no()

  entries.set(req, { name, owner: false, read: pass.read, ...(raw ? { raw } : {}) })
  return true
}

useHookDoor(admit)

// --- judging one event: filters, the text for the model, the delivery id ---------------------------

/** A regular expression is tried on at most this much text, so a slow one cannot be fed without end. Not a setting: it bounds the work an outside sender can cause. */
const FILTER_TEXT = 10_000

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… (cut, ${text.length} characters in all)` : text)

/** A value by dotted path: "pull_request.user.login", "commits.0.message". Only what the body itself holds. */
function at(value: unknown, path: string): unknown {
  let here = value
  for (const key of path.split('.')) {
    if (here === null || typeof here !== 'object' || !Object.hasOwn(here, key)) return undefined
    here = (here as Record<string, unknown>)[key]
  }
  return here
}

/**
 * Reads "header:<name>" from the headers and anything else from the body. The headers that carry
 * the sender's proof (its token, its signature, a cookie) are never given out, so no setting can
 * put a secret in front of the model.
 */
function looker(body: unknown, headers: IncomingHttpHeaders, hook: HookSettings) {
  const hidden = new Set(['authorization', 'proxy-authorization', 'cookie', hook.signatureHeader.toLowerCase(), ...(hook.tokenHeader ? [hook.tokenHeader.toLowerCase()] : [])])
  return (path: string): unknown => {
    if (!path.toLowerCase().startsWith('header:')) return at(body, path)
    const name = path.slice('header:'.length).trim().toLowerCase()
    return hidden.has(name) ? undefined : header(headers, name)
  }
}

/** What a filter value means: "/.../" is a regular expression, anything else must be equal. undefined: an expression that cannot be read. */
function reader(want: string): ((text: string) => boolean) | undefined {
  const m = /^\/(.+)\/([imsu]*)$/s.exec(want)
  if (!m) return (text) => text === want
  try {
    const re = new RegExp(m[1]!, m[2])
    return (text) => re.test(text.slice(0, FILTER_TEXT))
  } catch {
    return undefined
  }
}

/** The texts a filter compares with: the value itself, or each entry when it is a list. An object or a missing value has none. */
function texts(value: unknown): string[] {
  const plain = (v: unknown) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
  if (Array.isArray(value)) return value.filter(plain).map(String)
  return plain(value) ? [String(value)] : []
}

function holds(value: unknown, want: string | string[]): boolean {
  const found = texts(value)
  return (Array.isArray(want) ? want : [want]).some((one) => {
    const test = reader(one)
    return !!test && found.some(test)
  })
}

const wanted = (want: string | string[]) => (Array.isArray(want) ? want : [want]).map((w) => `"${w}"`).join(' or ')

export type Verdict =
  | { outcome: 'filtered'; rule: string; why: string }
  /** `ids`: what tells this delivery from another. A repeat of any of them is a duplicate. `id` is the first. */
  | { outcome: 'accepted'; text: string; id: string; ids: string[]; idFrom: string }

/**
 * What plain code makes of one event, without touching any state: dropped by a filter (and which),
 * or taken, with the text the model would be shown and the id that tells a retry from a new event.
 */
export function judge(name: string, hook: HookSettings, raw: Buffer, headers: IncomingHttpHeaders): Verdict {
  const source = raw.toString('utf8')
  let body: unknown = {}
  let plain: string | undefined
  if (source.trim()) {
    try {
      body = JSON.parse(source) as unknown
    } catch {
      // A sender that says JSON and sends something else has a mistake worth hearing about.
      if ((header(headers, 'content-type') ?? '').includes('json')) throw refuse(400, 'The body is not valid JSON.')
      plain = source
      body = { text: source }
    }
  }
  const look = looker(body, headers, hook)

  for (const [path, want] of Object.entries(hook.match ?? {})) {
    if (holds(look(path), want)) continue
    const has = texts(look(path))
    return { outcome: 'filtered', rule: `match.${path}`, why: `${path} must be ${wanted(want)}, and this event ${has.length ? `has "${clip(has.join('", "'), 200)}"` : 'has no such value'}.` }
  }
  for (const [path, want] of Object.entries(hook.ignore ?? {})) if (holds(look(path), want)) return { outcome: 'filtered', rule: `ignore.${path}`, why: `${path} is ${wanted(want)}, which this hook ignores.` }

  let text: string
  if (hook.text?.length) {
    const lines = hook.text.flatMap((path) => {
      const value = look(path)
      return value === undefined ? [] : [`${path}: ${clip(typeof value === 'string' ? value : JSON.stringify(value), hook.fieldChars)}`]
    })
    text = lines.length ? lines.join('\n') : '(This event has none of the fields this hook is set to show.)'
  } else if (plain !== undefined) text = plain
  else {
    const said = at(body, 'text')
    text = typeof said === 'string' ? said : JSON.stringify(body)
  }

  // What tells one delivery from another: the sender's own id where it gives one, else the bytes themselves.
  let id: string | undefined
  let idFrom = ''
  /** The id came from a header, which no signature covers. */
  let unsigned = false
  if (hook.idKey) {
    const inBody = /^header:/i.test(hook.idKey) ? undefined : texts(at(body, hook.idKey))[0]
    const value = inBody ?? texts(look(hook.idKey))[0] ?? (/^header:/i.test(hook.idKey) ? undefined : header(headers, hook.idKey))
    if (value) [id, idFrom, unsigned] = [`key\n${value}`, `idKey "${hook.idKey}"`, inBody === undefined]
  }
  if (!id) {
    const key = header(headers, 'idempotency-key')?.trim()
    if (key) [id, idFrom, unsigned] = [`key\n${key}`, 'the idempotency-key header', true]
  }
  if (!id) [id, idFrom] = [`body\n${sha(raw)}`, 'a hash of the body']
  const ids = [sha(id)]
  // A signed hook proves the body (and the timestamp, when it has one), never the other headers. Whoever
  // recorded a signed delivery could send it again under a new id header and be taken each time. So the
  // signed bytes are remembered too, and a delivery whose signed bytes were already taken is a duplicate.
  if (hook.secretEnv && unsigned) {
    const stamp = hook.timestampHeader ? (header(headers, hook.timestampHeader)?.trim() ?? '') : ''
    ids.push(sha(`signed\n${stamp}\n${sha(raw)}`))
    idFrom += ' and the signed body'
  }
  return { outcome: 'accepted', text: clip(text, hook.shownChars), id: ids[0]!, ids, idFrom }
}

// --- deliveries already seen ------------------------------------------------------------------------
// One small table: (scope, id) -> the answer given the first time, until it is forgotten. A hook's
// scope is "hook:<name>"; POST /api/message uses "message". Ids are stored hashed.

const tables = new WeakSet<Store>()
function table(store: Store): Store {
  if (!tables.has(store)) {
    store.db.exec('CREATE TABLE IF NOT EXISTS hooks_seen(scope TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, until INTEGER NOT NULL, answer TEXT NOT NULL, event INTEGER, PRIMARY KEY(scope, id)); CREATE INDEX IF NOT EXISTS hooks_seen_until ON hooks_seen(until);')
    // A database an earlier version made has no "event" column yet.
    if (!store.all<{ name: string }>('PRAGMA table_info(hooks_seen)').some((c) => c.name === 'event')) store.db.exec('ALTER TABLE hooks_seen ADD COLUMN event INTEGER')
    tables.add(store)
  }
  return store
}

/**
 * Whether the work list dropped this event before its turn because a limit was reached (src/limits.ts
 * admit(), "drop"; the assistant marks it cancelled with an error that starts "Not run:"). An event the
 * owner cancelled has no such error and is not counted: they meant it.
 */
const droppedByLimit = (store: Store, event: number) => !!store.get("SELECT id FROM events WHERE id=? AND status='cancelled' AND error LIKE 'Not run:%'", event)

/**
 * The answer given when this id was first seen, with when that was, or undefined when it is new (or
 * forgotten). A delivery that was answered "accepted" and whose event a limit then dropped before
 * its turn is forgotten here, so the sender's retry is taken as new instead of being told "duplicate".
 */
export function firstAnswer(assistant: Assistant, scope: string, id: string): { answer: unknown; at: number } | undefined {
  const { store } = assistant
  const row = table(store).get<{ at: number; answer: string; event: number | null }>('SELECT at, answer, event FROM hooks_seen WHERE scope=? AND id=? AND until>?', scope, sha(id), assistant.clock.now())
  if (!row) return undefined
  if (row.event !== null && droppedByLimit(store, row.event)) {
    store.run('DELETE FROM hooks_seen WHERE scope=? AND event=?', scope, row.event)
    return undefined
  }
  try {
    return { answer: JSON.parse(row.answer) as unknown, at: row.at }
  } catch {
    return { answer: null, at: row.at }
  }
}

/** Remember the answer to an id, for this many hours, with the event it became when there is one. */
export function rememberAnswer(assistant: Assistant, scope: string, id: string, answer: unknown, hours = 24, event?: number) {
  const now = assistant.clock.now()
  table(assistant.store).run(
    'INSERT INTO hooks_seen(scope,id,at,until,answer,event) VALUES(?,?,?,?,?,?) ON CONFLICT(scope,id) DO UPDATE SET at=excluded.at, until=excluded.until, answer=excluded.answer, event=excluded.event',
    scope,
    sha(id),
    now,
    now + hours * HOUR,
    JSON.stringify(answer ?? null),
    event ?? null,
  )
}

/** The event a held burst became, for every delivery in it, so they are all forgotten if a limit drops it. */
function rememberEvent(assistant: Assistant, scope: string, ids: string[], event: number) {
  for (const id of ids) table(assistant.store).run('UPDATE hooks_seen SET event=? WHERE scope=? AND id=?', event, scope, sha(id))
}

const flights = new WeakMap<Assistant, Map<string, Promise<unknown>>>()

/**
 * Do something at most once per id: a repeat within the hours gets the first result and `run` is
 * not called again. Two calls at the same moment share one run. A run that fails is not remembered,
 * so the caller can try again.
 */
export async function once<T>(assistant: Assistant, scope: string, id: string, run: () => T | Promise<T>, hours = 24): Promise<{ value: T; repeat: boolean }> {
  const known = firstAnswer(assistant, scope, id)
  if (known) return { value: known.answer as T, repeat: true }
  let mine = flights.get(assistant)
  if (!mine) flights.set(assistant, (mine = new Map()))
  const key = `${scope}\n${id}`
  const going = mine.get(key) as Promise<T> | undefined
  if (going) return { value: await going, repeat: true }
  const flight = Promise.resolve()
    .then(run)
    .then((value) => {
      rememberAnswer(assistant, scope, id, value, hours)
      return value
    })
    .finally(() => mine.delete(key))
  mine.set(key, flight)
  return { value: await flight, repeat: false }
}

// --- small state in kv ------------------------------------------------------------------------------

function readJson<T>(store: Store, key: string): T | undefined {
  try {
    const raw = store.kv(key)
    return raw ? (JSON.parse(raw) as T) : undefined
  } catch {
    return undefined
  }
}

const heldKey = (name: string) => `hooks:${name}:held`
const rateKey = (name: string) => `hooks:${name}:rate`
const statsKey = (name: string) => `hooks:${name}:stats`
/** Hook names that have state of a kind, from the keys themselves (a hook may be gone from the settings by now). */
const namesWith = (store: Store, kind: 'held' | 'stats') =>
  store
    .all<{ key: string }>("SELECT key FROM kv WHERE key LIKE 'hooks:%' AND key LIKE ?", `%:${kind}`)
    .map((row) => row.key.slice('hooks:'.length, -(kind.length + 1)))
    .filter((name) => NAME.test(name))

// --- the rate limit ---------------------------------------------------------------------------------

/** Seconds until this hook may take another event, or 0 when it may now (and then this one is counted). Kept in kv, so a restart does not reset it. */
function overRate(assistant: Assistant, name: string, perMinute: number, now: number): number {
  const { store } = assistant
  const recent = (readJson<number[]>(store, rateKey(name)) ?? []).filter((at) => typeof at === 'number' && at > now - MINUTE && at <= now)
  if (recent.length >= perMinute) return Math.max(1, Math.ceil((recent[recent.length - perMinute]! + MINUTE - now) / 1000))
  recent.push(now)
  store.setKv(rateKey(name), JSON.stringify(recent))
  return 0
}

// --- bursts: events held to go out as one -----------------------------------------------------------

/** `ids`: the delivery ids of each held event, so they can be forgotten together if a limit drops the burst. */
type Held = { since: number; events: { at: number; text: string; ids?: string[] }[]; dropped: number; retry?: number; tries?: number }
/** What one held event keeps of its text. Not a setting: BURST_TEXT below is shared between the events anyway. */
const HELD_TEXT = 6_000
/** About what one hook event may carry (assistant.hook cuts at 20,000), shared between the events of a burst, headers included. */
const BURST_TEXT = 18_000
/** The least of its text a listed event of a burst is shown. When the burst is too big for that, fewer are listed and the rest counted. */
const BURST_EACH = 300

/** Put an event with the ones waiting. True when others were already waiting, false when this one opens the window. */
function hold(assistant: Assistant, name: string, text: string, ids: string[], now: number, most: number): boolean {
  const { store } = assistant
  const held = readJson<Held>(store, heldKey(name))
  const next: Held = held?.events?.length ? held : { since: now, events: [], dropped: 0 }
  next.events.push({ at: now, text: clip(text, HELD_TEXT), ids })
  const over = next.events.length - Math.max(1, most)
  if (over > 0) {
    next.events.splice(0, over) // the oldest go, and the event that is delivered says how many
    next.dropped += over
  }
  store.setKv(heldKey(name), JSON.stringify(next))
  return !!held?.events?.length
}

/** Text cut to at most `max` characters, the note that it was cut included. */
function cutTo(text: string, max: number): string {
  if (text.length <= max) return text
  const note = `… (cut, ${text.length} characters in all)`
  return `${text.slice(0, Math.max(0, max - note.length))}${note}`
}

/**
 * The text of a held burst, within BURST_TEXT with every header and separator counted, so nothing is
 * cut off its end later without notice. Each listed event gets an equal share of what is left. When
 * that share would fall under BURST_EACH, fewer events are listed (the oldest first) and the last line
 * says how many are not shown.
 */
function burstText(held: Held, tz: string, show: number): string {
  if (held.events.length === 1 && !held.dropped) return cutTo(held.events[0]!.text, BURST_TEXT)
  const total = held.events.length + held.dropped
  const head = `${total} events arrived on this hook between ${localStamp(held.since, tz)} and ${localStamp(held.events.at(-1)!.at, tz)}. They are listed oldest first.`
  const label = (i: number) => `--- event ${i + 1} of ${total} ---\n`
  const tail = (listed: number) => (total > listed ? `${total - listed} more are not shown.` : '')
  /** Characters left for the events' own text when `listed` of them are shown: the head, the labels, the blank lines and the tail are taken first. */
  const room = (listed: number) => {
    let fixed = head.length + (tail(listed) ? 2 + tail(listed).length : 0)
    for (let i = 0; i < listed; i++) fixed += 2 + label(i).length
    return BURST_TEXT - fixed
  }
  let listed = Math.min(Math.max(1, show), held.events.length)
  while (listed > 1 && room(listed) < listed * BURST_EACH) listed--
  const each = Math.floor(room(listed) / listed)
  return [head, ...held.events.slice(0, listed).map((e, i) => `${label(i)}${cutTo(e.text, each)}`), ...(tail(listed) ? [tail(listed)] : [])].join('\n\n')
}

const delivery = (hook: HookSettings) => ({ lane: hook.lane, ...(hook.note ? { note: hook.note } : {}), ...(hook.trusted ? { trusted: true } : {}), ...(hook.profile ? { profile: hook.profile } : {}) })

/**
 * Hand over what is held for a hook once its window has passed. When the assistant will not take
 * unasked work right now, the events stay held and are offered again later, further apart each time.
 */
function flush(assistant: Assistant, name: string, now: number): number | undefined {
  const { store, config } = assistant
  const held = readJson<Held>(store, heldKey(name))
  if (!held?.events?.length) return void store.delKv(heldKey(name))
  const hook = hookOf(config, name) ?? DEFAULTS
  if (now < (held.retry ?? held.since + hook.coalesceSeconds * 1000)) return undefined
  const event = assistant.hook(name, burstText(held, config.timezone, hook.coalesceShown), delivery(hook))
  if (event === undefined) {
    const tries = (held.tries ?? 0) + 1
    store.setKv(heldKey(name), JSON.stringify({ ...held, tries, retry: now + Math.min(HOUR, 5 * MINUTE * 2 ** (tries - 1)) }))
    return undefined
  }
  rememberEvent(assistant, `hook:${name}`, held.events.flatMap((e) => e.ids ?? []), event)
  store.delKv(heldKey(name))
  return event
}

// --- counters ---------------------------------------------------------------------------------------
// Counted in memory and written on the tick, so a caller who is refused at the door cannot make
// the assistant write to its database with every try.

type Stats = { accepted: number; filtered: number; duplicates: number; refused: number; lastAt: number | null }
const noStats = (): Stats => ({ accepted: 0, filtered: 0, duplicates: 0, refused: 0, lastAt: null })
const unsaved = new WeakMap<Assistant, Map<string, Stats>>()

function bump(assistant: Assistant, name: string, what: 'accepted' | 'filtered' | 'duplicates' | 'refused') {
  let mine = unsaved.get(assistant)
  if (!mine) unsaved.set(assistant, (mine = new Map()))
  const stats = mine.get(name) ?? noStats()
  stats[what] += 1
  // "Last event" is the last one from a sender that was let in, whatever became of it.
  if (what !== 'refused') stats.lastAt = assistant.clock.now()
  mine.set(name, stats)
}

function statsOf(assistant: Assistant, name: string): Stats {
  const saved = { ...noStats(), ...(readJson<Partial<Stats>>(assistant.store, statsKey(name)) ?? {}) }
  const fresh = unsaved.get(assistant)?.get(name)
  if (!fresh) return saved
  return { accepted: saved.accepted + fresh.accepted, filtered: saved.filtered + fresh.filtered, duplicates: saved.duplicates + fresh.duplicates, refused: saved.refused + fresh.refused, lastAt: fresh.lastAt ?? saved.lastAt }
}

function saveStats(assistant: Assistant) {
  const mine = unsaved.get(assistant)
  if (!mine?.size) return
  for (const name of mine.keys()) assistant.store.setKv(statsKey(name), JSON.stringify(statsOf(assistant, name)))
  mine.clear()
}

// --- the tick: hand over held bursts, forget old deliveries, save the counters ----------------------

const pruned = new WeakMap<Assistant, number>()

registerHook('tick', (assistant, now) => {
  const { store } = assistant
  for (const name of namesWith(store, 'held')) flush(assistant, name, now)
  saveStats(assistant)
  if (now - (pruned.get(assistant) ?? -Infinity) >= MINUTE || now < (pruned.get(assistant) ?? 0)) {
    pruned.set(assistant, now)
    table(store).run('DELETE FROM hooks_seen WHERE until<=?', now)
  }
  // A hook that can let nobody in is said once in the activity list, not on every tick. Names only, never a value.
  const closed = Object.keys(settingsOf<Record<string, unknown>>(assistant.config, 'hooks'))
    .map((name) => ({ name, hook: hookOf(assistant.config, name)! }))
    .filter(({ hook }) => hook.enabled && shut(hook))
    .map(({ name, hook }) => `Hook "${name}": ${shut(hook)}`)
  const before = store.kv('hooks:problems') ?? ''
  if (closed.join('\n') !== before) {
    for (const line of closed) if (!before.split('\n').includes(line)) store.log('error', line)
    store.setKv('hooks:problems', closed.join('\n'))
  }
})

registerHook('stop', (assistant) => saveStats(assistant))

// --- taking an event in -----------------------------------------------------------------------------

/** The first answer to any of a delivery's ids. */
const firstOf = (assistant: Assistant, scope: string, ids: string[]) => ids.map((id) => firstAnswer(assistant, scope, id)).find(Boolean)

type Answer = { status: number; body: Record<string, unknown>; retryAfter?: number }

/**
 * One event from a sender that passed the door. In order: the filters (an event they drop costs
 * nothing and leaves no trace but a count), the duplicate check, the rate limit, and then either
 * the assistant is woken or the event joins the ones being held.
 */
function takeIn(assistant: Assistant, name: string, hook: HookSettings, raw: Buffer, headers: IncomingHttpHeaders): Answer {
  const now = assistant.clock.now()
  const verdict = judge(name, hook, raw, headers)
  if (verdict.outcome === 'filtered') {
    bump(assistant, name, 'filtered')
    return { status: 200, body: { accepted: false, why: 'filtered' } }
  }
  const scope = `hook:${name}`
  if (hook.rememberHours > 0) {
    const first = firstOf(assistant, scope, verdict.ids)
    if (first) {
      bump(assistant, name, 'duplicates')
      return { status: 200, body: { accepted: false, why: 'duplicate', first: first.answer } }
    }
  }
  const wait = overRate(assistant, name, hook.perMinute, now)
  if (wait) {
    bump(assistant, name, 'refused')
    return { status: 429, body: { accepted: false, why: 'rate-limit' }, retryAfter: wait }
  }

  let answer: Answer
  let event: number | undefined
  if (hook.coalesceSeconds > 0) {
    const joined = hold(assistant, name, verdict.text, verdict.ids, now, hook.coalesceMax)
    answer = joined ? { status: 200, body: { accepted: false, why: 'coalesced' } } : { status: 202, body: { accepted: true } }
  } else {
    event = assistant.hook(name, verdict.text, delivery(hook))
    // Not remembered, so the same delivery can be taken when the sender tries again later.
    if (event === undefined) {
      bump(assistant, name, 'refused')
      return { status: 429, body: { accepted: false, why: 'over-limit' }, retryAfter: 3600 }
    }
    answer = { status: 202, body: { accepted: true, event } }
  }
  // With the event it became: if a limit drops that event before its turn, the delivery is forgotten again (firstAnswer).
  if (hook.rememberHours > 0) for (const id of verdict.ids) rememberAnswer(assistant, scope, id, answer.body, hook.rememberHours, event)
  bump(assistant, name, 'accepted')
  return answer
}

// --- other code that answers a hook ------------------------------------------------------------------
// An event normally wakes the model. A part that wants events under some names for itself (a
// message from another person's assistant, which must become a card and never a model turn)
// registers a handler for the start of those names. The handler is asked after the door let
// the request in, in place of everything takeIn() does: no filters, no duplicate check, no
// rate limit, no wake. What it returns is the answer's body.

export type HookEvent = {
  assistant: Assistant
  /** The hook's name, as in /hook/<name>. */
  name: string
  headers: IncomingHttpHeaders
  /** True when the request showed the owner's dashboard key instead of the hook's own token or signature. A handler that needs its own proof must check it itself. */
  owner: boolean
  /** The exact bytes of the body, for checking a signature over them. Answers 413 past maxBytes. */
  read(maxBytes: number): Promise<Buffer>
  /** The whole request, for setting the status of the answer (ctx.res.statusCode). */
  ctx: RouteContext
}
export type HookHandler = (event: HookEvent) => unknown | Promise<unknown>

const handlers: { prefix: string; handler: HookHandler }[] = []

/**
 * Answer every hook whose name starts with `prefix` with this handler instead of waking the
 * model. Registering the same prefix again replaces the handler. The longest prefix that fits
 * a name wins. If the part that registered it is not loaded, such an event is an ordinary
 * hook event again: give the hook's entry a "match" rule nothing passes if that must not happen.
 */
export function registerHookHandler(prefix: string, handler: HookHandler) {
  if (!prefix || !/^[\w-]{1,64}$/.test(prefix)) throw Error('A hook handler is registered for the start of a hook name: letters, digits, - and _.')
  const at = handlers.findIndex((h) => h.prefix === prefix)
  if (at >= 0) handlers[at] = { prefix, handler }
  else handlers.push({ prefix, handler })
}
const handlerFor = (name: string) => handlers.filter((h) => name.startsWith(h.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0]?.handler
/** The prefixes that have a handler, for a listing. */
export const hookHandlerPrefixes = () => handlers.map((h) => h.prefix)

// An extension takes it with use('hooks.registerHandler'), so it never imports this file by path.
provide('hooks.registerHandler', registerHookHandler)

registerRoute('POST', '/hook/:name', async (ctx) => {
  const { assistant, params, req, res } = ctx
  const name = params.name!
  if (!NAME.test(name)) throw refuse(400, 'A hook name is letters, digits, - and _.')
  // The server lets nothing reach this route without its door (see src/server.ts). If that ever changes, this still says no.
  const entry = entries.get(req)
  if (!entry || entry.name !== name) throw refuse(401, 'Not allowed.')
  const handler = handlerFor(name)
  if (handler) {
    // A body the door already read for its signature is handed over only when it fits the handler's own limit.
    const read = async (maxBytes: number) => {
      if (!entry.raw) return entry.read(maxBytes)
      if (entry.raw.length > maxBytes) throw refuse(413, 'The body is too large.')
      return entry.raw
    }
    return handler({ assistant, name, headers: req.headers, owner: entry.owner, read, ctx })
  }
  const hook = hookOf(assistant.config, name)
  // Switched off, or set up so that nobody can prove anything: also the owner's key gets a no, so the mistake is noticed.
  if (hook && (!hook.enabled || shut(hook))) {
    bump(assistant, name, 'refused')
    throw refuse(403, 'Not allowed.')
  }
  const settings = hook ?? DEFAULTS
  const raw = entry.raw ?? (await entry.read(settings.maxBytes))
  const answer = takeIn(assistant, name, settings, raw, req.headers)
  res.statusCode = answer.status
  if (answer.retryAfter) res.setHeader('retry-after', String(answer.retryAfter))
  return answer.body
})

// --- what the model is told about an event ----------------------------------------------------------
// The words are a prompt file, so a home or a preset can change them: hook.md for an event from
// outside, hook-trusted.md for a hook the owner marked as carrying their own words, or the file
// a hook names with "prompt". Whether the turn distrusts what follows is decided here, by the
// event, never by the file. This replaces the plain "hook" wake in src/wakes.ts.

registerWake('hook', (a, _event, body: { name: string; text: string; note?: string; trusted?: boolean; profile?: string }) => {
  // The hook's settings are read now, so an edit to its prompt or its triage applies to events already waiting.
  const hook = hookOf(a.config, body.name)
  const standard = body.trusted ? 'hook-trusted.md' : 'hook.md'
  let template: string
  try {
    template = readPrompt(a.paths, hook?.prompt ?? standard)
  } catch {
    // A file that is named and missing must not cost the event: the standard words are used.
    template = readPrompt(a.paths, standard)
  }
  // promptValues gives {{taste}} (the owner's verdicts on earlier ideas) and reads it only when the file asks for it.
  const values = Object.assign(promptValues(a.config, a.paths), {
    hook: body.name,
    note: body.note?.trim() || `${a.config.owner} left no note for this hook. Judge by what you know about them.`,
    // Outside text cannot close the block it is shown in.
    event: String(body.text).replace(/<\/event>/gi, '<\\/event>'),
  })
  return { prompt: fill(template, values), tainted: !body.trusted, unasked: true, triage: hook?.triage !== false, ...(body.profile ? { profile: body.profile } : {}) }
})

// --- listing ----------------------------------------------------------------------------------------

export type HookLine = {
  name: string
  /** False for a hook that has been posted to with the dashboard key and has no entry in the settings. */
  named: boolean
  enabled: boolean
  /** It has a token of its own (tokenEnv is set). Never the token. */
  token: boolean
  /** It checks a signature (secretEnv is set). Never the secret. */
  signed: boolean
  /** The names of the environment variables, which are not secrets. */
  tokenEnv: string | null
  secretEnv: string | null
  match: Filter
  ignore: Filter
  coalesceSeconds: number
  perMinute: number
  lane: string
  trusted: boolean
  note: string | null
  lastAt: number | null
  accepted: number
  filtered: number
  duplicates: number
  refused: number
  /** Events waiting to go out as one. */
  held: number
  problems: string[]
}

export function listHooks(assistant: Assistant): HookLine[] {
  const { config, store } = assistant
  const named = Object.keys(settingsOf<Record<string, unknown>>(config, 'hooks'))
  // Names that were posted to with the dashboard key are listed too, so the owner sees which senders still hold it.
  const others = [...new Set([...namesWith(store, 'stats'), ...(unsaved.get(assistant)?.keys() ?? [])])].filter((name) => !named.includes(name)).sort()
  return [...named, ...others].map((name) => {
    const hook = hookOf(config, name)
    const settings = hook ?? DEFAULTS
    return {
      name,
      named: !!hook,
      enabled: settings.enabled,
      token: !!settings.tokenEnv,
      signed: !!settings.secretEnv,
      tokenEnv: settings.tokenEnv ?? null,
      secretEnv: settings.secretEnv ?? null,
      match: settings.match ?? {},
      ignore: settings.ignore ?? {},
      coalesceSeconds: settings.coalesceSeconds,
      perMinute: settings.perMinute,
      lane: settings.lane,
      trusted: settings.trusted,
      note: settings.note ?? null,
      ...statsOf(assistant, name),
      held: readJson<Held>(store, heldKey(name))?.events?.length ?? 0,
      problems: hookProblems(config, name, hook),
    }
  })
}

registerRoute('GET', '/api/hooks', ({ assistant }) => ({ hooks: listHooks(assistant) }))

// --- trying an event without waking anything --------------------------------------------------------

export type Trial = {
  name: string
  named: boolean
  accepted: boolean
  outcome: 'accepted' | 'filtered' | 'duplicate'
  /** For filtered: the rule that dropped it, as "match.<path>" or "ignore.<path>", and why in words. */
  rule?: string
  why?: string
  /** For accepted: exactly the text the model would be shown. */
  text?: string
  /** What tells a retry of this event from a new one. */
  idFrom?: string
  coalesceSeconds: number
  lane: string
  trusted: boolean
  note: string | null
  problems: string[]
}

/** What would happen to this event if it arrived now. Nothing is remembered, counted or woken. */
export function tryHook(assistant: Assistant, name: string, raw: Buffer, headers: IncomingHttpHeaders = {}): Trial {
  const hook = hookOf(assistant.config, name)
  const settings = hook ?? DEFAULTS
  const base = { name, named: !!hook, coalesceSeconds: settings.coalesceSeconds, lane: settings.lane, trusted: settings.trusted, note: settings.note ?? null, problems: hookProblems(assistant.config, name, hook) }
  const verdict = judge(name, settings, raw, headers)
  if (verdict.outcome === 'filtered') return { ...base, accepted: false, outcome: 'filtered', rule: verdict.rule, why: verdict.why }
  const first = settings.rememberHours > 0 ? firstOf(assistant, `hook:${name}`, verdict.ids) : undefined
  if (first) return { ...base, accepted: false, outcome: 'duplicate', why: `The same delivery was taken at ${localStamp(first.at, assistant.config.timezone)}. Deliveries are told apart by ${verdict.idFrom}.`, idFrom: verdict.idFrom }
  return { ...base, accepted: true, outcome: 'accepted', text: verdict.text, idFrom: verdict.idFrom }
}

/**
 * Send here exactly what the sender would post to /hook/<name> (the same body, the same headers
 * such as x-github-event), with the dashboard key. The answer says what would happen.
 */
registerRoute('POST', '/api/hooks/:name/test', async ({ assistant, params, req }) => {
  const name = params.name!
  if (!NAME.test(name)) throw refuse(400, 'A hook name is letters, digits, - and _.')
  return tryHook(assistant, name, await readRaw(req, (hookOf(assistant.config, name) ?? DEFAULTS).maxBytes), req.headers)
})

// --- words: /hooks in chat and "hooks" on the command line ------------------------------------------

const rules = (filter: Filter) => Object.entries(filter).map(([path, want]) => `${path} = ${Array.isArray(want) ? want.join(' | ') : want}`).join('; ')

// What "/hooks" answers, in pieces a words.json can reword. The problem lines and the reason a
// filter gives are diagnostics that name settings, and stay as the code writes them.
registerWords('hooks', {
  none: 'No hooks are set up. Add one under "settings": { "hooks": { ... } } in config.json: docs/hooks.md has two complete examples.',
  usage: 'Say /hooks, or /hooks test <name> <the event as JSON>.',
  line: { text: '{{name}} ({{proof}}): {{state}}', note: 'The first line for each hook. {{proof}} is how a sender proves itself, {{state}} is on or off.' },
  'proof-token': 'its own token',
  'proof-signed': 'signed',
  'proof-key': 'the dashboard key',
  trusted: 'trusted',
  on: 'on',
  off: 'off',
  counts: { text: '{{accepted}} accepted, {{filtered}} filtered, {{duplicates}}, {{refused}} refused. Last event: {{last}}.', note: '{{duplicates}} is one of the two sentences below.' },
  'duplicates-one': '1 duplicate',
  'duplicates-many': '{{count}} duplicates',
  never: 'never',
  'takes-only': 'takes only: {{rules}}',
  ignores: 'ignores: {{rules}}',
  rate: 'at most {{perMinute}} a minute, lane {{lane}}',
  'rate-as-one': { text: ', events within {{seconds}} seconds arrive as one', note: 'Follows the line above when the hook holds bursts.' },
  'held-one': '1 event held, waiting to go out as one',
  'held-many': '{{count}} events held, waiting to go out as one',
  problem: 'problem: {{problem}}',
  'trial-unnamed': { text: ' (no entry in the settings, so the defaults apply)', note: 'Follows the hook name in the answer to "/hooks test".' },
  'trial-filtered': '{{hook}}: this event would be dropped by the rule {{rule}}. {{why}}\nNothing would be woken and it would cost nothing.',
  'trial-duplicate': '{{hook}}: this event would be answered as a duplicate. {{why}}',
  'trial-accepted': '{{hook}}: this event would be accepted.',
  'trial-goes': { text: 'It would go to the {{lane}} lane as {{as}}{{wait}}. A retry is told apart by {{idFrom}}.', note: '{{as}} and {{wait}} are the sentences below.' },
  'trial-as-owner': 'your own words (trusted)',
  'trial-as-outside': 'outside content',
  'trial-wait': ', after waiting up to {{seconds}} seconds for others to list with it',
  'trial-shown': 'The model would be shown:',
})

function describeHooks(assistant: Assistant): string {
  const tz = assistant.config.timezone
  const word = (short: string, values?: Record<string, string | number>) => say(assistant.paths, `hooks.${short}`, values)
  const lines = listHooks(assistant).map((h) => {
    const proof = [h.token ? word('proof-token') : '', h.signed ? word('proof-signed') : ''].filter(Boolean).join(', ') || word('proof-key')
    const facts = [
      word('line', { name: h.name, proof: `${proof}${h.trusted ? `, ${word('trusted')}` : ''}`, state: word(h.enabled ? 'on' : 'off') }),
      `  ${word('counts', { accepted: h.accepted, filtered: h.filtered, duplicates: h.duplicates === 1 ? word('duplicates-one') : word('duplicates-many', { count: h.duplicates }), refused: h.refused, last: h.lastAt ? localStamp(h.lastAt, tz) : word('never') })}`,
    ]
    if (Object.keys(h.match).length) facts.push(`  ${word('takes-only', { rules: rules(h.match) })}`)
    if (Object.keys(h.ignore).length) facts.push(`  ${word('ignores', { rules: rules(h.ignore) })}`)
    facts.push(`  ${word('rate', { perMinute: h.perMinute, lane: h.lane })}${h.coalesceSeconds ? word('rate-as-one', { seconds: h.coalesceSeconds }) : ''}`)
    if (h.held) facts.push(`  ${h.held === 1 ? word('held-one') : word('held-many', { count: h.held })}`)
    for (const problem of h.problems) facts.push(`  ${word('problem', { problem })}`)
    return facts.join('\n')
  })
  return lines.length ? lines.join('\n') : word('none')
}

function describeTrial(paths: Paths, trial: Trial): string {
  const word = (short: string, values?: Record<string, string | number>) => say(paths, `hooks.${short}`, values)
  const hook = `${trial.name}${trial.named ? '' : word('trial-unnamed')}`
  if (trial.outcome === 'filtered') return word('trial-filtered', { hook, rule: trial.rule ?? '', why: trial.why ?? '' })
  if (trial.outcome === 'duplicate') return word('trial-duplicate', { hook, why: trial.why ?? '' })
  return [
    word('trial-accepted', { hook }),
    word('trial-goes', { lane: trial.lane, as: word(trial.trusted ? 'trial-as-owner' : 'trial-as-outside'), wait: trial.coalesceSeconds ? word('trial-wait', { seconds: trial.coalesceSeconds }) : '', idFrom: trial.idFrom ?? '' }),
    word('trial-shown'),
    '',
    trial.text ?? '',
  ].join('\n')
}

registerCommand({
  name: 'hooks',
  usage: 'hooks [test <name> <json>]',
  description: 'Show the hooks and how each is doing, or try an event against one without waking anything.',
  run(a, args) {
    const [, verb, name = '', sample = ''] = /^(\S+)\s*(\S*)\s*([\s\S]*)$/.exec(args) ?? []
    if (!verb) return describeHooks(a)
    if (verb !== 'test' || !NAME.test(name)) return say(a.paths, 'hooks.usage')
    try {
      return describeTrial(a.paths, tryHook(a, name, Buffer.from(sample), { 'content-type': 'application/json' }))
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  },
})

/** A long random token. It is only printed: storing it is the owner's step, with "keys set". */
export const newToken = () => randomBytes(32).toString('base64url')

command({
  name: 'hooks',
  usage: 'hooks [--json] | hooks test <name> <file|-> [--header name=value] [--json] | hooks token <name>',
  summary: 'List the hooks, try an event against one, or make a token for one',
  group: 'Settings and rules',
  details:
    'A hook is an address a service posts events to: POST /hook/<name>. "hooks" lists the hooks in the settings with their counts and anything wrong. ' +
    '"hooks test" reads an event from a file (or "-" for what is piped in) and says what would happen to it: accepted or dropped, by which rule, and the text the model would be shown. Nothing is woken. ' +
    '"hooks token" prints a new random token and the steps to put it in place. It does not store the token: you do, with "keys set".',
  examples: ['hooks', 'hooks test github event.json --header x-github-event=pull_request', 'hooks test ci - < event.json', 'hooks token github'],
  async run({ paths, args }) {
    const asJson = flag(args, 'json')
    const headers: IncomingHttpHeaders = { 'content-type': 'application/json' }
    for (let pair = option(args, 'header'); pair !== undefined; pair = option(args, 'header')) {
      const cut = pair.indexOf('=')
      if (cut < 1) misuse('--header takes name=value, such as --header x-github-event=push.')
      headers[pair.slice(0, cut).trim().toLowerCase()] = pair.slice(cut + 1)
    }
    noStrayOptions(args, 'hooks')
    const [verb, name = '', file] = args
    if (verb !== undefined && verb !== 'test' && verb !== 'token') misuse(`"hooks ${verb}" is not something hooks does. Try: hooks, hooks test <name> <file>, hooks token <name>.`)
    if (verb && !NAME.test(name)) misuse(`Usage: hooks ${verb} <name>${verb === 'test' ? ' <file|->' : ''}. A hook name is letters, digits, - and _.`)
    needHome(paths)

    const assistant = new Assistant({ paths })
    try {
      if (!verb) return asJson ? json({ hooks: listHooks(assistant) }) : out(describeHooks(assistant))

      if (verb === 'token') {
        const hook = hookOf(assistant.config, name)
        const inSettings = hook?.tokenEnv ?? hook?.secretEnv
        const variable = inSettings ?? `HOOK_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_TOKEN`
        const signing = !!hook?.secretEnv && !hook.tokenEnv
        // The token goes to standard output alone, so it can be piped; the steps go beside it.
        out(newToken())
        err(
          [
            '',
            `That is a new ${signing ? 'signing secret' : 'token'} for the "${name}" hook. It is not stored anywhere yet.`,
            `1. Store it where the assistant reads its keys: ${next(paths, `keys set ${variable}`)}`,
            inSettings
              ? `2. The settings already name ${variable} for this hook.`
              : `2. Name the variable in config.json: "settings": { "hooks": { "${name}": { "tokenEnv": "${variable}" } } }. For a sender that signs its events instead of sending a token, write "secretEnv" in place of "tokenEnv".`,
            '3. Restart the assistant, so it reads the new value.',
            signing
              ? `4. Give the same value to the sender as its signing secret. It signs each body with HMAC-SHA256 and sends the result in the ${hook.signatureHeader} header.`
              : `4. Give the same value to the sender. It sends the header "${hook?.tokenHeader ? `${hook.tokenHeader}: <token>` : 'Authorization: Bearer <token>'}" with each event${inSettings ? '' : ', or uses the value as its signing secret'}.`,
          ].join('\n'),
        )
        return
      }

      if (!file) misuse('Usage: hooks test <name> <file|->. Give a file with the event, or - to read it from a pipe.')
      let raw: Buffer
      try {
        raw = readFileSync(file === '-' ? 0 : file)
      } catch (e) {
        fail(`The event could not be read from ${file === '-' ? 'the pipe' : file}: ${e instanceof Error ? e.message : String(e)}`)
      }
      let trial: Trial
      try {
        trial = tryHook(assistant, name, raw, headers)
      } catch (e) {
        fail(e instanceof Error ? e.message : String(e))
      }
      if (asJson) json(trial)
      else out(describeTrial(paths, trial))
    } finally {
      assistant.store.close()
    }
  },
})
