// The source kinds that ship with the assistant: url, feed, file, command and mcp. Each is
// one registerSourceKind call: `check` returns what is new since last time, `problems` says
// what is missing from a source's settings. Copy the smallest one (feed) to write your own.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { SECRET_MARKS } from '../policy.ts'
import { listIn, registerSourceKind, toItem, type Source, type SourceContext, type SourceItem } from './core.ts'
import { parseFeed } from './feed.ts'
import { mcpCallTool } from './mcp.ts'
import { excerpt, globToRegExp, htmlToText, looksLikeHtml, pathGet, sha, stable } from './text.ts'

const hostOf = (address: string) => {
  try {
    return new URL(address).host
  } catch {
    return 'that address'
  }
}

/** A source's headers with "${NAME}" filled in. Every value is treated as a secret, since it may be a login. */
function headersOf(headers: Record<string, string> | undefined, ctx: SourceContext): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers ?? {})) {
    out[name.toLowerCase()] = ctx.expand(value)
    ctx.secret(out[name.toLowerCase()]!)
  }
  return out
}

const needsAddress = (source: Source) => (!source.url ? ['it needs a url.'] : /^https?:\/\//i.test(source.url) ? [] : ['its url must start with http:// or https://.'])

/**
 * Fetch a source's address, sending back the validators the server gave last time so an
 * unchanged page costs it almost nothing. undefined: the server said nothing changed.
 */
async function fetchIfChanged(source: Source, ctx: SourceContext) {
  const headers = headersOf(source.headers, ctx)
  const etag = ctx.kv.get('etag')
  const modified = ctx.kv.get('modified')
  if (etag) headers['if-none-match'] ??= etag
  if (modified) headers['if-modified-since'] ??= modified
  const res = await ctx.http(source.url!, { headers })
  if (res.status === 304) {
    ctx.note('the server says nothing changed')
    return undefined
  }
  if (res.status < 200 || res.status >= 300) throw Error(`${hostOf(source.url!)} answered ${res.status}`)
  for (const [key, header] of [['etag', 'etag'], ['modified', 'last-modified']] as const) {
    const value = res.headers.get(header)
    if (value) ctx.kv.set(key, value)
    else ctx.kv.del(key)
  }
  if (res.truncated) ctx.note(`only the first ${ctx.maxBytes} bytes were read`)
  return res
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw Error(`${what} is not JSON`)
  }
}

/** The part of a body the owner chose to watch: a JSON path, or a pattern written /like this/. */
function selected(body: string, select: string): string {
  const pattern = /^\/(.+)\/([a-z]*)$/s.exec(select)
  if (pattern) {
    let re: RegExp
    try {
      re = new RegExp(pattern[1]!, pattern[2])
    } catch {
      throw Error('select is not a pattern that can be read')
    }
    const found = re.global ? [...body.matchAll(re)] : [re.exec(body)].filter((m): m is RegExpExecArray => !!m)
    // A page that no longer has the watched part is a broken watcher, not news: say so instead of waking.
    if (!found.length) throw Error('select matched nothing in the answer')
    return found.map((m) => m[1] ?? m[0]).join('\n')
  }
  const value = pathGet(parseJson(body, 'the answer'), select)
  if (value === undefined) throw Error(`there is nothing at "${select}" in the answer`)
  return typeof value === 'string' ? value : stable(value, 1)
}

/** A body in the form that is compared: what a page says, or JSON with its keys in order, or the text. */
function normalised(body: string, contentType: string): string {
  if (looksLikeHtml(body, contentType)) return htmlToText(body)
  if (/json/i.test(contentType) || /^\s*[[{]/.test(body)) {
    try {
      return stable(JSON.parse(body), 1)
    } catch {
      // Not JSON after all: compare it as text.
    }
  }
  return body
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()
}

// --- url: a page or a JSON address, woken when what it says changes ------------------------------

registerSourceKind('url', {
  problems: needsAddress,
  async check(source, ctx) {
    const res = await fetchIfChanged(source, ctx)
    if (!res) return []
    if (source.map) {
      const list = listIn(parseJson(res.text, 'the answer'), source.map.items)
      if (!list) throw Error('the answer holds no list of items. Say where it is with map.items.')
      return ctx.unseen(list.map((raw) => toItem(raw, source.map)))
    }
    const watched = source.select ? selected(res.text, source.select) : normalised(res.text, res.headers.get('content-type') ?? '')
    return ctx.changed(watched, { title: `"${ctx.name}" changed`, url: source.url })
  },
})

// --- feed: RSS or Atom, one item per new entry ----------------------------------------------------

registerSourceKind('feed', {
  problems: needsAddress,
  async check(source, ctx) {
    const res = await fetchIfChanged(source, ctx)
    if (!res) return []
    const { entries } = parseFeed(res.text)
    // Oldest first, so a batch reads in the order things happened. Feeds list the newest first.
    const dated = entries.every((entry) => entry.at !== undefined)
    const ordered = dated ? [...entries].sort((a, b) => a.at! - b.at!) : [...entries].reverse()
    return ctx.unseen(ordered.map((entry) => ({ ...entry, title: entry.title || '(no title)' })))
  },
})

// --- file: a file or a folder inside the folders the assistant may work in -----------------------

const MAX_FILES = 2000
const MAX_DEPTH = 8

const within = (path: string, dirs: string[]) => dirs.some((dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep))

/** The real place of a path, following links. For a path that is not there yet: its nearest folder that is. */
function realPlace(path: string): string {
  let at = path
  const missing: string[] = []
  while (!existsSync(at) && dirname(at) !== at) {
    missing.unshift(basename(at))
    at = dirname(at)
  }
  return join(realpathSync(at), ...missing)
}
const realOrSame = (path: string) => {
  try {
    return realPlace(path)
  } catch {
    return path
  }
}

/** Refuse a path the assistant itself would not be let near: outside its folders, or its rules, keys and database. */
function allowedPlace(path: string, ctx: SourceContext): string {
  const real = realPlace(path)
  if (!within(real, ctx.roots.map(realOrSame))) throw Error('that path is outside the folders the assistant may work in: its workspace, its memory, and areas you opened for writing')
  if (within(real, ctx.protected.map(realOrSame)) || SECRET_MARKS.some((mark) => `${real}/`.includes(mark))) throw Error('that path holds settings or secrets the assistant does not read')
  return real
}

const isText = (bytes: Buffer) => !bytes.subarray(0, 4000).includes(0)

registerSourceKind('file', {
  problems: (source) => (source.path ? [] : ['it needs a path.']),
  check(source, ctx) {
    const given = source.path!
    const expanded = given === '~' ? homedir() : given.startsWith('~/') ? join(homedir(), given.slice(2)) : given
    const place = allowedPlace(isAbsolute(expanded) ? resolve(expanded) : resolve(ctx.paths.workspace, expanded), ctx)
    if (!existsSync(place)) {
      ctx.note('nothing is at that path yet')
      return []
    }
    const top = statSync(place)

    // One file: say what changed in it when it is text, and only that it changed when it is not.
    if (top.isFile()) {
      const name = basename(place)
      if (top.size <= ctx.maxBytes) {
        const bytes = readFileSync(place)
        if (isText(bytes)) return ctx.changed(bytes.toString('utf8'), { title: `${name} changed` }).map((item) => ({ ...item, at: Math.floor(top.mtimeMs) }))
      }
      return ctx.changed(`${top.size} bytes, changed ${new Date(top.mtimeMs).toISOString()}`, { title: `${name} changed` })
    }

    // A folder: remember each file's size, time and content hash, and report the new and the changed ones.
    const matches = globToRegExp(source.glob ?? '*')
    const deep = /\*\*|\//.test(source.glob ?? '')
    const before = JSON.parse(ctx.kv.get('files') ?? '{}') as Record<string, { s: string; h: string }>
    const now: Record<string, { s: string; h: string }> = {}
    const items: SourceItem[] = []
    let dirty = false
    const walk = (dir: string, depth: number) => {
      for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        // Hidden files and links are left alone: a link could point anywhere.
        if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (deep && depth < MAX_DEPTH) walk(full, depth + 1)
          continue
        }
        const rel = relative(place, full).split(sep).join('/')
        if (!entry.isFile() || !matches.test(rel)) continue
        if (Object.keys(now).length >= MAX_FILES) throw Error(`more than ${MAX_FILES} files match. Narrow the glob.`)
        const stat = lstatSync(full)
        const sig = `${stat.size}:${Math.floor(stat.mtimeMs)}`
        const known = before[rel]
        if (known?.s === sig) {
          now[rel] = known
          continue
        }
        const bytes = stat.size <= ctx.maxBytes ? readFileSync(full) : undefined
        const hash = bytes ? sha(bytes.toString('base64')).slice(0, 24) : sig
        now[rel] = { s: sig, h: hash }
        dirty = true
        if (known?.h === hash) continue // touched, not changed
        const text = bytes && isText(bytes) ? excerpt(bytes.toString('utf8'), 1500) : `${stat.size} bytes`
        items.push({ id: `${rel}:${hash}`, title: `${known ? 'Changed' : 'New file'}: ${rel}`, text, at: Math.floor(stat.mtimeMs) })
      }
    }
    walk(place, 0)
    // A file that is gone is forgotten, so one that comes back counts as new.
    if (dirty || Object.keys(before).length !== Object.keys(now).length) ctx.kv.set('files', JSON.stringify(now))
    return items
  },
})

// --- command: a program the owner named in the settings -------------------------------------------

/** The little of the assistant's own environment a program is given. Its keys and tokens stay behind. */
const PASSED_ON = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR']

registerSourceKind('command', {
  problems: (source) => (source.command ? [] : ['it needs a command.']),
  async check(source, ctx) {
    const env: Record<string, string> = {}
    for (const name of PASSED_ON) if (process.env[name] !== undefined) env[name] = process.env[name]!
    for (const [name, value] of Object.entries(source.env ?? {})) env[name] = ctx.expand(value)
    const cwd = source.cwd ? resolve(ctx.paths.workspace, source.cwd) : ctx.paths.workspace
    // The program and its arguments are the settings' own words, passed on as a list. Nothing found by a check is ever added to them.
    const result = await ctx.run(source.command!, [...(source.args ?? [])], { cwd, env, maxBytes: ctx.maxBytes, signal: ctx.signal })
    if (ctx.signal.aborted) throw Error('the program did not finish in time')
    if (result.code !== 0 && !result.truncated) throw Error(`the program ended with ${result.code === null ? 'a signal' : `code ${result.code}`}${result.stderr.trim() ? `: ${result.stderr.trim().slice(0, 300)}` : ''}`)
    if (result.truncated) ctx.note(`only the first ${ctx.maxBytes} bytes of output were read`)
    if (source.json) {
      if (result.truncated) throw Error(`the output is larger than ${ctx.maxBytes} bytes, so it cannot be read as JSON`)
      const list = listIn(parseJson(result.stdout, 'the output'), source.map?.items)
      if (!list) throw Error('the output holds no list of items. Say where it is with map.items.')
      return ctx.unseen(list.map((raw) => toItem(raw, source.map)))
    }
    const output = result.stdout
      .split('\n')
      .map((line) => line.trimEnd())
      .join('\n')
      .trim()
    return ctx.changed(output, { title: `"${ctx.name}" changed` })
  },
})

// --- mcp: a tool on one of the connected tool servers ---------------------------------------------

/** The larger of two cursor values: by number when both are numbers, else as text (which orders ISO times rightly). */
const larger = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? (b > a ? b : a) : String(b) > String(a) ? b : a)

registerSourceKind('mcp', {
  problems(source, config) {
    const found: string[] = []
    const server = source.server ? config.mcp[source.server] : undefined
    if (!source.server) found.push('it needs a server (a name under "mcp" in the settings).')
    else if (!server) found.push(`there is no MCP server called "${source.server}" in the settings.`)
    else if (!server.url) found.push(`the MCP server "${source.server}" is a local program. A source can only call a server that has a url.`)
    else if (server.enabled === false) found.push(`the MCP server "${source.server}" is switched off.`)
    if (!source.tool) found.push('it needs a tool.')
    if (source.cursor && !source.cursor.result === !source.cursor.item) found.push('cursor needs exactly one of result and item.')
    return found
  },
  async check(source, ctx) {
    const server = ctx.config.mcp[source.server!]!
    const args: Record<string, unknown> = { ...(source.arguments ?? {}) }
    const cursor = source.cursor
    if (cursor) {
      const saved = ctx.kv.get('cursor')
      if (saved !== undefined) args[cursor.arg] = JSON.parse(saved) as unknown
      else if (cursor.initial !== undefined) args[cursor.arg] = cursor.initial
    }
    // The same wall the model's tool calls pass: a tool the rules deny, or one that always needs a yes, is not called.
    const refused = ctx.refusal(`mcp__${source.server}__${source.tool}`, args)
    if (refused) throw Error(refused)
    const answer = await mcpCallTool({ url: server.url!, headers: headersOf(server.headers, ctx) }, source.tool!, args, { fetch: ctx.fetch, signal: ctx.signal, maxBytes: ctx.maxBytes })
    const list = typeof answer.value === 'string' ? undefined : listIn(answer.value, source.map?.items)
    if (cursor) {
      let next: unknown
      if (cursor.result) next = pathGet(answer.value, cursor.result)
      else if (list?.length) {
        const values = list.map((raw) => pathGet(raw, cursor.item)).filter((v) => v !== undefined && v !== null && v !== '')
        next = cursor.pick === 'first' ? values[0] : cursor.pick === 'max' ? values.reduce(larger, values[0]) : values.at(-1)
      }
      // Only text and numbers are sent back: anything else is not a place to continue from.
      if ((typeof next === 'string' && next) || typeof next === 'number') ctx.kv.set('cursor', JSON.stringify(next))
    }
    // A tool that answers with one text or one object, not a list: any change in it counts.
    if (!list) return ctx.changed(typeof answer.value === 'string' ? answer.value : stable(answer.value, 1), { title: `"${ctx.name}" changed` })
    // The seen list still applies with a cursor, since many tools repeat the item the cursor points at.
    return ctx.unseen(list.map((raw) => toItem(raw, source.map)))
  },
})
